#!/usr/bin/env python3
"""Train per-subgroup next-observation rank probability models on CRM snapshots."""

import argparse
import json
import os
import sys
from collections import Counter

# These are set before loading NumPy or scikit-learn, including when started by Node.
for env_name in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS",
                 "VECLIB_MAXIMUM_THREADS", "NUMEXPR_NUM_THREADS", "BLIS_NUM_THREADS"):
    os.environ[env_name] = "1"

from threadpoolctl import threadpool_limits

from models import (TARGETS, VERSION, baseline_candidate, frozen_baseline, frozen_previous,
                    predict, rounded, train_target)
from samples import build_samples, iso, temporal_split
from signals import lag_evidence, movement_shift


def coverage(samples):
    counts = Counter(key for row in samples for key in row.values)
    return {key: {"observations": count, "share": rounded(count / len(samples))}
            for key, count in sorted(counts.items())}


def make_forecasts(latest, active, metrics):
    if not latest or not any(item.get("qualified_for_forecasts") for item in metrics.values()):
        return []
    newest = max(point.at for point, _ in latest)
    recent = [(point, x) for point, x in latest if newest - point.at <= 48 * 3600]
    picked = sorted(recent, key=lambda row: (-row[0].at, row[0].sku, row[0].context))[:30]
    forecasts = []
    for k in reversed(TARGETS):
        key = str(k)
        if not metrics[key].get("qualified_for_forecasts"):
            continue
        scores = predict(active[key], [x for _, x in picked])
        forecasts.extend({
            "sku": point.sku, "context": point.context, "run_id": point.run,
            "observed_at": iso(point.at), "rank": point.rank, "depth": point.depth,
            "state": point.state, "target_top": k, "probability": rounded(estimate),
            "model_id": active[key]["model_id"], "scope": "next_observed_listing",
        } for (point, _), estimate in zip(picked, scores) if point.top(k) is not None)
    return forecasts


def analyze_group(group):
    gid = group["group_id"]
    samples, latest, quality = build_samples(group["observations"])
    split = temporal_split(samples)
    quality["feature_coverage"] = coverage(samples)
    quality["min_gap_hours"], quality["max_gap_hours"] = .5, 48
    metrics, candidates, interpretation, active = {}, {}, {}, {}
    previous = group.get("previous")
    meets_support = split is not None and quality["sku_count"] >= 3
    for k in TARGETS:
        key = str(k)
        incumbent = frozen_previous(previous, k)
        if meets_support:
            active[key], metrics[key], candidates[key], interpretation[key] = train_target(split, incumbent, k)
        else:
            active[key] = incumbent or frozen_baseline(k)
            metrics[key] = {"decision": "insufficient_support",
                            "qualified_for_forecasts": False}
            candidates[key] = [baseline_candidate(k)]
            interpretation[key] = []
    any_qualified = any(item.get("qualified_for_forecasts") for item in metrics.values())
    any_evaluated = any(item.get("baseline") for item in metrics.values())
    if any_qualified:
        status, reason = "model_qualified", "Есть модель, показавшая преимущество над сохранением места на отдельном историческом отрезке."
    elif any(item["decision"] == "retained_waiting_for_new_holdout" for item in metrics.values()):
        status, reason = "validation_pending", "Сохранена предыдущая версия. Для повторной проверки нужны четыре новые независимые даты."
    elif any_evaluated:
        status, reason = "baseline_preferred", "Подтверждённого улучшения над прогнозом сохранения места нет на новых данных."
    else:
        status = "insufficient_data"
        if quality["sku_count"] < 3:
            reason = "Для проверки нужны минимум три SKU с соседними сопоставимыми наблюдениями."
        elif split is None:
            reason = "Нужны 14 дат сопоставимых снимков с достаточным разнесением обучающего, отборочного и контрольного отрезков."
        else:
            reason = "На разных датах должно быть больше наблюдений входа в целевой ТОП и позиций за его пределами."
    return {
        "group_id": gid, "status": status, "reason": reason,
        "active_model": {"version": VERSION, "primary_target": 10, "targets": active},
        "metrics": {"primary_target": 10, "targets": metrics},
        "quality": quality, "candidates": candidates, "features": interpretation,
        "forecasts": make_forecasts(latest, active, metrics),
        "drift": movement_shift(samples), "lags": lag_evidence(samples),
    }


def analyze(payload):
    if not isinstance(payload, dict) or payload.get("schema_version") != 1:
        raise ValueError("invalid ranking payload version")
    groups = payload.get("groups")
    if not isinstance(groups, list):
        raise ValueError("missing ranking groups")
    ids = set()
    result = []
    with threadpool_limits(limits=1):
        for group in groups:
            if (not isinstance(group, dict) or not isinstance(group.get("group_id"), str)
                    or not group["group_id"] or not isinstance(group.get("observations"), list)
                    or group["group_id"] in ids):
                raise ValueError("invalid or duplicate ranking group")
            ids.add(group["group_id"])
            result.append(analyze_group(group))
    return {"schema_version": 1, "version": VERSION, "groups": result}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=argparse.FileType("r", encoding="utf-8"), default=sys.stdin)
    parser.add_argument("--output", type=argparse.FileType("w", encoding="utf-8"), default=sys.stdout)
    parser.add_argument("--json-lines", action="store_true", help="Read and return one subgroup per line.")
    args = parser.parse_args(argv)
    try:
        if args.json_lines:
            ids = set()
            with threadpool_limits(limits=1):
                for line in args.input:
                    group = json.loads(line)
                    if not isinstance(group, dict):
                        raise ValueError("invalid ranking group")
                    gid = group.get("group_id")
                    if not isinstance(gid, str) or not gid or gid in ids or not isinstance(group.get("observations"), list):
                        raise ValueError("invalid or duplicate ranking group")
                    ids.add(gid)
                    output = analyze_group(group)
                    json.dump(output, args.output, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
                    args.output.write("\n")
                    args.output.flush()
        else:
            result = analyze(json.load(args.input))
            json.dump(result, args.output, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
            args.output.write("\n")
    except (ValueError, KeyError) as error:
        parser.exit(2, f"Ranking math: {error}\n")


if __name__ == "__main__":
    main()
