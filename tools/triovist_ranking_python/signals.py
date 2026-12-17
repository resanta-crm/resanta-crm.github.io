"""Explore lagged associations and comparable-window movement shifts."""

from collections import defaultdict

import numpy as np
from scipy.stats import binomtest

from models import interval, rounded


CONTROLS = ("price", "availability", "delivery")
LAGS = (("price", .01), ("relative_price", .005), ("reviews", 1))
HORIZONS = ((.5, 6), (6, 24), (24, 48))


def lag_evidence(samples):
    observed = defaultdict(lambda: defaultdict(list))
    for row in samples:
        before, after = row.source, row.target
        if before.rank is None or after.rank is None:
            continue
        hours = (after.at - before.at) / 3600
        horizon = next(((lo, hi) for lo, hi in HORIZONS if lo <= hours < hi), HORIZONS[-1])
        improvement = before.rank - after.rank
        for feature, epsilon in LAGS:
            controls = [key for key in CONTROLS if key != feature]
            if not all(key in before.values and key in after.values and
                       abs(before.values[key]-after.values[key]) < .01 for key in controls):
                continue
            for days in (1, 3, 7):
                difference = row.values.get(f"{feature}_change_{days}d")
                if difference is not None and abs(difference) >= epsilon:
                    signed_move = improvement * np.sign(difference)
                    observed[(feature, days, horizon)][row.date].append((signed_move, before.sku))
    out = []
    for (name, days, horizon), dates in observed.items():
        if len(dates) < 4:
            continue
        daily = [float(np.median([value for value, sku in dates[date]]))
                 for date in sorted(dates)]
        magnitude = rounded(np.median(daily))
        nonzero = [d for d in daily if d]
        p = binomtest(sum(d > 0 for d in nonzero), len(nonzero)).pvalue if nonzero else 1.0
        halfway = len(daily) // 2
        same_direction = np.sign(np.median(daily[:halfway])) == np.sign(np.median(daily[halfway:]))
        sku_count = len({sku for rows in dates.values() for _, sku in rows})
        out.append({
            "feature": name, "change_window_days": days, "rank_horizon_hours": list(horizon),
            "median_signed_rank_move": magnitude, "dates": len(dates), "sku_count": sku_count,
            "p_value": rounded(p), "replicated_direction": bool(same_direction),
            "status": "exploratory", "meaning": "observed_lag_association_only",
        })
    # Adjust for the predeclared grid, including sparse cells which cannot be estimated.
    possible_tests = len(LAGS) * len(HORIZONS) * 3
    for item in out:
        item["adjusted_p_value"] = rounded(min(1, item["p_value"] * possible_tests))
        if (item["adjusted_p_value"] < .05 and item["replicated_direction"] and
                item["sku_count"] >= 3 and abs(item["median_signed_rank_move"]) >= 1):
            item["status"] = "replicated_association"
    return sorted(out, key=lambda x: (x["adjusted_p_value"], -x["dates"], x["feature"]))


def movement_shift(samples):
    calendar = sorted({row.date for row in samples})
    if len(calendar) < 14:
        return {"status": "insufficient_data",
                "reason": "Для проверки перестройки нужны два календарных отрезка по семь дат наблюдения."}
    earlier, later = set(calendar[-14:-7]), set(calendar[-7:])
    buckets = defaultdict(lambda: defaultdict(list))
    for row in samples:
        if row.source.rank is None or row.target.rank is None or row.date not in earlier | later:
            continue
        buckets[(row.source.context, row.source.depth)][row.date].append(
            abs(row.source.rank - row.target.rank))
    common = [timeline for timeline in buckets.values()
              if len(set(timeline) & earlier) >= 5 and len(set(timeline) & later) >= 5]
    if not common:
        return {"status": "insufficient_data",
                "reason": "Обе части истории должны содержать одинаковые контексты с пятью точными датами в каждом."}
    # One value per context and day, then a daily median to avoid dense query dominance.
    def movement(dates):
        return [float(np.median(day_rows)) for day in sorted(dates)
                if (day_rows := [np.median(timeline[day]) for timeline in common if day in timeline])]
    old, new = movement(earlier), movement(later)
    old_median, new_median = np.median(old), np.median(new)
    before_ci = interval(np.array(old), statistic="median")
    after_ci = interval(np.array(new), statistic="median")
    separated = before_ci[1] < after_ci[0] or after_ci[1] < before_ci[0]
    return {
        "status": "movement_shift" if abs(new_median - old_median) >= 3 and separated else "no_clear_shift",
        "previous_median": rounded(old_median), "recent_median": rounded(new_median),
        "previous_from": min(earlier), "recent_from": min(later), "recent_through": max(later),
        "comparable_contexts": len(common), "previous_dates": len(old), "recent_dates": len(new),
        "meaning": "movement_change_only_not_algorithm_proof",
    }
