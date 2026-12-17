"""Fit two compact comparators and persist executable parameters as JSON."""

import hashlib
import json
from collections import defaultdict

import numpy as np
from scipy.special import expit
from scipy.stats import rankdata
from sklearn.ensemble import ExtraTreesClassifier
from sklearn.linear_model import LogisticRegression

from samples import iso, moment


VERSION = "ranking-python-v1"
TARGETS = (3, 5, 10)
BASELINE = "persistence"
FAMILIES = ("logistic", "extra_trees")
MIN_GAIN = 0.002
RANDOM_STATE = 1729


def rounded(number):
    return round(float(number), 6)


def labels(rows, k):
    return np.array([r.target.top(k) for r in rows], dtype=np.float64)


def persistence(rows, k):
    return np.array([r.source.top(k) for r in rows], dtype=np.float64)


def matrices(rows, names, medians=None):
    x = np.array([[value.get(name, np.nan) for name in names] for value in rows],
                 dtype=np.float64).reshape((len(rows), len(names)))
    missing = np.isnan(x)
    if medians is None:
        medians = np.nanmedian(x, axis=0)
    return np.column_stack((np.where(missing, medians, x), missing))


def usable_names(train):
    values = defaultdict(list)
    for row in train:
        for key, value in row.values.items():
            values[key].append(value)
    return sorted(key for key, items in values.items()
                  if len(items) >= max(8, len(train) // 20) and min(items) < max(items))


def model_id(payload):
    def canonical(value):
        if isinstance(value, dict):
            return {key: canonical(item) for key, item in value.items()}
        if isinstance(value, list):
            return [canonical(item) for item in value]
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            # Node parses JSON numbers as binary64 and can serialize 1.0 as 1.
            return float(value or 0).hex()
        return value

    content = json.dumps(canonical(payload), sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(content.encode()).hexdigest()[:20]


def tree_parameters(estimator):
    tree = estimator.tree_
    p = tree.value[:, 0, :]
    return {"left": tree.children_left.tolist(), "right": tree.children_right.tolist(),
            "feature": tree.feature.tolist(), "threshold": tree.threshold.tolist(),
            "probability": (p[:, 1] / p.sum(axis=1)).tolist()}


def fit(family, train, k, names):
    values = [r.values for r in train]
    medians = [float(np.median([item[name] for item in values if name in item]))
               for name in names]
    x = matrices(values, names, medians)
    y = labels(train, k)
    first = min(r.source.at for r in train)
    last = max(r.target.at for r in train)
    artifact = {"family": family, "version": VERSION, "target": k, "names": names,
                "medians": medians, "trained_from": iso(first), "trained_through": iso(last),
                "training_rows": len(train)}
    if family == "logistic":
        means, sd = x.mean(axis=0), x.std(axis=0)
        sd[sd < 1e-8] = 1
        classifier = LogisticRegression(C=0.25, max_iter=160, random_state=RANDOM_STATE)
        classifier.fit((x - means) / sd, y)
        artifact.update({"means": means.tolist(), "scales": sd.tolist(),
                         "coefficients": classifier.coef_[0].tolist(),
                         "intercept": float(classifier.intercept_[0])})
    else:
        classifier = ExtraTreesClassifier(
            n_estimators=24, max_depth=4, min_samples_leaf=max(5, len(train) // 130),
            n_jobs=1, random_state=RANDOM_STATE,
        )
        classifier.fit(x, y)
        artifact["trees"] = [tree_parameters(estimator) for estimator in classifier.estimators_]
    artifact["model_id"] = model_id(artifact)
    return artifact


def predict_tree(tree, x):
    children_left = np.asarray(tree["left"])
    children_right = np.asarray(tree["right"])
    features = np.asarray(tree["feature"])
    thresholds = np.asarray(tree["threshold"])
    values = np.asarray(tree["probability"])
    nodes = np.zeros(len(x), dtype=int)
    for _ in range(5):
        branches = children_left[nodes] >= 0
        if not branches.any():
            return values[nodes]
        selected = nodes[branches]
        goes_left = x[branches, features[selected]] <= thresholds[selected]
        nodes[branches] = np.where(goes_left, children_left[selected], children_right[selected])
    raise ValueError("invalid frozen tree depth")


def predict(model, values):
    x = matrices(values, model["names"], model["medians"])
    if model["family"] == "logistic":
        clean = (x - model["means"]) / model["scales"]
        return expit(clean @ model["coefficients"] + model["intercept"])
    # scikit-learn tree splits evaluate float32 feature vectors.
    x = x.astype(np.float32)
    return np.mean([predict_tree(tree, x) for tree in model["trees"]], axis=0)


def frozen_baseline(k):
    return {"family": BASELINE, "version": VERSION, "target": k,
            "model_id": f"persistence-k{k}", "trained_through": None}


def frozen_previous(previous, k):
    if not isinstance(previous, dict) or previous.get("version") != VERSION:
        return None
    targets = previous.get("targets")
    target = targets.get(str(k)) if isinstance(targets, dict) else None
    if not isinstance(target, dict) or target.get("family") not in FAMILIES:
        return None
    if target.get("target") != k or moment(target.get("trained_through")) is None:
        return None
    intentionally_unhashed = {"model_id", "validated_through"}
    without_stamp = {key: value for key, value in target.items() if key not in intentionally_unhashed}
    if model_id(without_stamp) != target.get("model_id"):
        return None
    try:
        probe = predict(target, [{}])
    except (ValueError, KeyError, TypeError, IndexError, FloatingPointError):
        return None
    return target if probe.shape == (1,) and np.isfinite(probe).all() else None


def blocks(values, rows):
    buckets = defaultdict(list)
    for row, value in zip(rows, values):
        buckets[row.date].append(value)
    return np.array([np.mean(bucket) for bucket in buckets.values()])


def interval(daily_values, statistic="mean"):
    length = len(daily_values)
    if length < 4:
        return [None, None]
    block_size = 3 if length >= 8 else 2
    rng = np.random.default_rng(RANDOM_STATE)
    block_count = (length + block_size - 1) // block_size
    starts = rng.integers(length, size=(1600, block_count, 1))
    indices = ((starts + np.arange(block_size)) % length).reshape(1600, -1)[:, :length]
    blocks = daily_values[indices]
    reduced = np.median(blocks, axis=1) if statistic == "median" else blocks.mean(axis=1)
    return [rounded(x) for x in np.quantile(reduced, [0.025, 0.975])]


def block_gain(reference, challenger, y, rows):
    by_day = blocks((reference-y) ** 2 - (challenger-y) ** 2, rows)
    return {"mean": rounded(by_day.mean()), "ci95": interval(by_day), "days": len(by_day)}


def query_auc(probability, target, rows):
    groups = defaultdict(list)
    for i, row in enumerate(rows):
        groups[(row.target.context, row.target.depth, row.target.run)].append(i)
    scores = []
    for indices in groups.values():
        target_group = target[indices] == 1
        m = int(target_group.sum())
        n = len(indices) - m
        if m and n:
            ranks = rankdata(probability[indices])
            scores.append((ranks[target_group].sum() - m*(m+1)/2) / (m*n))
    return (rounded(np.mean(scores)) if scores else None, len(scores))


def measure(probability, y, rows):
    loss = (probability-y) ** 2
    daily_loss = blocks(loss, rows)
    auc, auc_runs = query_auc(probability, y, rows)
    return {
        "brier": rounded(daily_loss.mean()), "brier_ci95": interval(daily_loss),
        "accuracy": rounded(blocks((probability >= .5) == y, rows).mean()),
        "query_auc": auc, "query_auc_runs": auc_runs, "rows": len(rows),
        "days": len(daily_loss), "positives": int(y.sum()),
    }


def accepts_gain(stat):
    low, _ = stat["ci95"]
    return stat["mean"] >= MIN_GAIN and low is not None and low > 0


def matched(rows, k):
    return [r for r in rows if r.source.top(k) is not None and r.target.top(k) is not None]


def class_gate(rows, k, min_rows, min_dates):
    variants = defaultdict(set)
    counts = defaultdict(int)
    for r in rows:
        target = r.target.top(k)
        variants[target].add(r.date)
        counts[target] += 1
    return all(counts[bit] >= min_rows and len(variants[bit]) >= min_dates for bit in (0, 1))


def explain(model, holdout):
    values = [r.values for r in holdout]
    explanation = []
    for name in model["names"]:
        seen = [(r, x) for r, x in zip(holdout, values) if name in x]
        if len(seen) < 12:
            continue
        rows, actual = zip(*seen)
        if len({r.date for r in rows}) < 4:
            continue
        low, high = np.quantile([x[name] for x in actual], [.25, .75])
        if np.isclose(low, high):
            continue
        odds_low = predict(model, [{**x, name: low} for x in actual])
        odds_high = predict(model, [{**x, name: high} for x in actual])
        difference = blocks((odds_high - odds_low) * 100, rows)
        estimate = rounded(difference.mean())
        ci = interval(difference)
        if abs(estimate) < .05:
            continue
        explanation.append({
            "feature": name, "from": rounded(low), "to": rounded(high),
            "model_change_pp": estimate, "ci95_pp": ci,
            "direction": "higher" if ci[0] > 0 else "lower" if ci[1] < 0 else "unclear",
            "observations": len(rows), "days": len(difference),
            "meaning": "model_sensitivity_association_only",
        })
    return sorted(explanation, key=lambda x: abs(x["model_change_pp"]), reverse=True)[:6]


def qualified_incumbent(previous, holdout, k):
    last = moment(previous.get("validated_through")) or moment(previous["trained_through"])
    rows = [r for r in holdout if r.source.at > last]
    if len({r.date for r in rows}) < 4 or not class_gate(rows, k, 3, 2):
        return None
    y = labels(rows, k)
    reference = persistence(rows, k)
    probabilities = predict(previous, [r.values for r in rows])
    return {"rows": rows, "y": y, "reference": reference, "probabilities": probabilities,
            "gain": block_gain(reference, probabilities, y, rows)}


def baseline_candidate(k):
    return {"family": BASELINE, "model_id": f"persistence-k{k}"}


def train_target(split, previous, k):
    train, validation, holdout = (matched(segment, k) for segment in split)
    base = frozen_baseline(k)
    if not (class_gate(train, k, 8, 3) and class_gate(validation, k, 3, 2)
            and class_gate(holdout, k, 3, 2)):
        return previous or base, {"decision": "insufficient_class_support",
                      "qualified_for_forecasts": False,
                      "reason": f"ТОП-{k}: в хронологических окнах мало независимых дней со входом и выходом из целевого ТОП.",
                      "train_rows": len(train), "validation_rows": len(validation),
                      "holdout_rows": len(holdout)}, [baseline_candidate(k)], []
    names = usable_names(train)
    yv, yt = labels(validation, k), labels(holdout, k)
    baseline_v, baseline_t = persistence(validation, k), persistence(holdout, k)
    evidence = {
        "baseline": measure(baseline_t, yt, holdout),
        "validation_from": validation[0].date, "holdout_from": holdout[0].date,
        "holdout_through": holdout[-1].date, "train_through": train[-1].date,
        "train_rows": len(train), "validation_rows": len(validation),
        "holdout_rows": len(holdout),
    }
    active = base
    winner = None
    candidates = [{**baseline_candidate(k), "validation": measure(baseline_v, yv, validation),
                   "holdout": evidence["baseline"]}]
    eligible = []
    validation_features, holdout_features = ([r.values for r in rows] for rows in (validation, holdout))
    if names:
        for family in FAMILIES:
            artifact = fit(family, train, k, names)
            pv, pt = predict(artifact, validation_features), predict(artifact, holdout_features)
            quality = {
                "family": family, "model_id": artifact["model_id"],
                "validation": measure(pv, yv, validation), "holdout": measure(pt, yt, holdout),
                "holdout_gain_vs_persistence": block_gain(baseline_t, pt, yt, holdout),
            }
            candidates.append(quality)
            eligible.append((quality["validation"]["brier"], artifact, quality))
        score, artifact, quality = min(eligible, key=lambda item: item[0])
        if candidates[0]["validation"]["brier"] - score >= MIN_GAIN:
            winner = (artifact, quality)
    previous_check = qualified_incumbent(previous, holdout, k) if previous is not None else None
    active_has_current_evidence = False
    if previous is not None and previous_check is None:
        active = previous
        decision = "retained_waiting_for_new_holdout"
    elif winner is not None and accepts_gain(winner[1]["holdout_gain_vs_persistence"]):
        artifact = winner[0]
        if previous_check is None:
            active = artifact
            active_has_current_evidence = True
            decision = "promoted"
        else:
            rows, target = previous_check["rows"], previous_check["y"]
            fresh_v = predict(artifact, [r.values for r in rows])
            over_old = block_gain(previous_check["probabilities"], fresh_v, target, rows)
            over_base = block_gain(previous_check["reference"], fresh_v, target, rows)
            evidence["new_window_gain_vs_previous"] = over_old
            evidence["new_window_gain_vs_persistence"] = over_base
            if accepts_gain(over_old) and accepts_gain(over_base):
                active = artifact
                active_has_current_evidence = True
                decision = "promoted_over_previous"
            elif accepts_gain(previous_check["gain"]):
                active = previous
                active_has_current_evidence = True
                decision = "retained_previous"
            else:
                decision = "reverted_to_persistence"
    elif previous_check is not None and accepts_gain(previous_check["gain"]):
        active = previous
        active_has_current_evidence = True
        decision = "retained_previous"
    else:
        decision = "reverted_to_persistence" if previous is not None else "baseline_preferred"
    evidence["decision"] = decision
    evidence["qualified_for_forecasts"] = active["family"] != BASELINE and active_has_current_evidence
    features = []
    if active["family"] == BASELINE:
        evidence["active"] = evidence["baseline"]
    elif active_has_current_evidence:
        evaluation = holdout if previous_check is None else previous_check["rows"]
        p = predict(active, [r.values for r in evaluation])
        evidence["active"] = measure(p, labels(evaluation, k), evaluation)
        evidence["active_gain_vs_persistence"] = block_gain(
            persistence(evaluation, k), p, labels(evaluation, k), evaluation)
        evidence["active_evaluation_from"] = evaluation[0].date
        features = explain(active, evaluation)
        active = {**active, "validated_through": iso(evaluation[-1].target.at)}
    return active, evidence, candidates, features
