"""Turn ordered observations into leak-safe next-observation ranking samples."""

from bisect import bisect_right
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from math import cos, isfinite, log1p, pi, sin
from re import compile


MIN_GAP = 30 * 60
MAX_GAP = 48 * 3600
DAY = 86400
MINSK = timezone(timedelta(hours=3))
EXACT_STATES = {"exact", "observed", "visible", "in_top120", "ranked"}
CENSORED_STATES = {"outside_depth", "out_of_depth", "beyond_depth"}
FEATURES = {
    "price", "relative_price", "availability", "stock", "delivery",
    "reviews", "rating", "photos", "description", "attributes", "promo",
    "discount", "advertising", "popularity", "relevance", "instalment",
    "sell_in_monthly_change", "retail_sales_1d", "retail_sales_3d",
    "retail_sales_7d", "retail_sales_14d", "retail_sales_30d",
    "retail_sales_history", "verified_views", "verified_conversion",
    "market_top10_turnover", "market_price_index",
}
LAG_FEATURES = ("price", "relative_price", "reviews")
ISO_FRACTION = compile(r"\.(\d+)(?=Z$|[+-]\d\d:\d\d$)")


def moment(value):
    if not isinstance(value, str) or not value:
        return None
    try:
        # PostgreSQL trims trailing zeroes to 1–6 digits. Python 3.9 needs six.
        normalized = ISO_FRACTION.sub(lambda m: "." + m[1][:6].ljust(6, "0"), value)
        stamp = datetime.fromisoformat(normalized.replace("Z", "+00:00"))
        seconds = stamp.timestamp() if stamp.tzinfo else None
        return seconds if seconds is not None and isfinite(seconds) else None
    except (ValueError, OverflowError):
        return None


def iso(seconds):
    return datetime.fromtimestamp(seconds, timezone.utc).isoformat()


def local_date(seconds):
    return datetime.fromtimestamp(seconds, MINSK).date().isoformat()


def number(value):
    if isinstance(value, (int, float)) and abs(value) <= 1e15 and isfinite(value):
        return float(value)
    return None


def integral(value):
    n = number(value)
    return int(n) if n is not None and n == int(n) and not isinstance(value, bool) else None


@dataclass(frozen=True)
class Point:
    sku: str
    context: str
    run: str
    at: float
    rank: int
    depth: int
    state: str
    values: dict

    def top(self, k):
        if self.rank is not None:
            return int(self.rank <= k) if self.depth >= k or self.rank <= k else None
        if self.state == "not_found":
            return 0
        if self.state in CENSORED_STATES and self.depth >= k:
            return 0
        return None


@dataclass(frozen=True)
class Sample:
    source: Point
    target: Point
    date: str
    values: dict


def read_point(row, quality):
    if not isinstance(row, dict):
        return None
    sku, context, run = (row.get(key) for key in ("sku", "context", "run_id"))
    if not all(isinstance(value, str) and value for value in (sku, context, run)):
        return None
    at = moment(row.get("observed_at"))
    depth = integral(row.get("depth"))
    if at is None or depth is None or not 1 <= depth <= 10000:
        return None
    state = row.get("state")
    if not isinstance(state, str):
        return None
    rank = integral(row.get("rank"))
    if state in EXACT_STATES and rank is not None and 1 <= rank <= depth:
        state = "exact"
    else:
        if state in EXACT_STATES or (rank is not None and state in (*CENSORED_STATES, "not_found")):
            state = "invalid"
        rank = None
    values = {}
    source_values = row.get("features") or {}
    times = row.get("feature_times") or {}
    if isinstance(source_values, dict) and isinstance(times, dict):
        for key, raw in source_values.items():
            name = "sell_in_monthly_change" if key == "sales" else key
            value = number(raw)
            if name not in FEATURES or value is None:
                continue
            if key in times:
                sourced_at = moment(times[key])
                if sourced_at is None or sourced_at > at:
                    quality["future_or_undated_features"] += 1
                    continue
            values[name] = value
    return Point(sku, context, run, at, rank, depth, state, values)


def points_by_run(rows, quality):
    runs = defaultdict(list)
    for point in rows:
        runs[point.run].append(point)
    points = []
    for run in runs.values():
        point = max(run, key=lambda value: value.at)
        if len({(p.rank, p.state, p.depth, p.at) for p in run}) > 1:
            quality["ambiguous_runs"] += 1
            point = Point(point.sku, point.context, point.run, point.at, None,
                          point.depth, "ambiguous", {})
        else:
            # Independent feature columns may disagree in a duplicate join. Use only their
            # common values; row order must not decide which price or rating the model sees.
            if len(run) > 1:
                values = {key: value for key, value in point.values.items()
                          if all(other.values.get(key) == value for other in run)}
                point = Point(point.sku, point.context, point.run, point.at, point.rank,
                              point.depth, point.state, values)
        points.append(point)
    return sorted(points, key=lambda point: point.at)


def design(points, seconds, index):
    anchor = points[index]
    stamp = datetime.fromtimestamp(anchor.at, MINSK)
    week = stamp.weekday() * 2 * pi / 7
    cycle = (stamp.hour + stamp.minute / 60) * 2 * pi / 24
    values = {**anchor.values, "weekday_sin": sin(week), "weekday_cos": cos(week),
              "hour_sin": sin(cycle), "hour_cos": cos(cycle)}
    if anchor.rank is not None:
        values["log_previous_rank"] = log1p(anchor.rank)
    values["previous_censored"] = int(anchor.rank is None)
    if index and 0 < anchor.at - points[index - 1].at <= MAX_GAP:
        prior = points[index - 1]
        if anchor.rank is not None and prior.rank is not None:
            values["prior_rank_movement"] = prior.rank - anchor.rank
    for days in (1, 3, 7):
        cutoff = anchor.at - days * DAY
        earlier = bisect_right(seconds, cutoff, hi=index) - 1
        if earlier < 0 or cutoff - points[earlier].at > DAY:
            continue
        past = points[earlier]
        for factor in LAG_FEATURES:
            if factor in anchor.values and factor in past.values:
                values[f"{factor}_change_{days}d"] = anchor.values[factor] - past.values[factor]
    return values


def build_samples(rows):
    quality = Counter(observations=len(rows), invalid_observations=0, ambiguous_runs=0,
                      future_or_undated_features=0, skipped_gaps=0, unobservable_pairs=0)
    timelines = defaultdict(list)
    for row in rows:
        p = read_point(row, quality)
        if p is None:
            quality["invalid_observations"] += 1
            continue
        timelines[(p.sku, p.context, p.depth)].append(p)
    result, latest = [], []
    for series in timelines.values():
        points = points_by_run(series, quality)
        seconds = [p.at for p in points]
        p = points[-1]
        if p.top(10) is not None:
            latest.append((p, design(points, seconds, len(points) - 1)))
        for i, (a, b) in enumerate(zip(points, points[1:])):
            if not MIN_GAP <= b.at - a.at <= MAX_GAP:
                quality["skipped_gaps"] += 1
                continue
            if a.top(10) is None or b.top(10) is None:
                quality["unobservable_pairs"] += 1
                continue
            result.append(Sample(a, b, local_date(b.at), design(points, seconds, i)))
    result.sort(key=lambda r: (r.target.at, r.target.run, r.target.sku, r.target.context))
    quality.update(usable_pairs=len(result), sku_count=len({r.source.sku for r in result}),
                   contexts=len({(r.source.context, r.source.depth) for r in result}),
                   dates=len({r.date for r in result}),
                   censored_targets=sum(r.target.rank is None for r in result))
    return result, latest, dict(quality)


def temporal_split(samples):
    dates = sorted({row.date for row in samples})
    if len(dates) < 14:
        return None
    test_count = max(4, len(dates) // 5)
    validation_count = max(3, len(dates) // 5)
    test_at = dates[-test_count]
    validation_at = dates[-(test_count + validation_count)]
    batches = ([r for r in samples if r.date < validation_at],
               [r for r in samples if validation_at <= r.date < test_at],
               [r for r in samples if r.date >= test_at])
    # Purge the full overlapping parser run and the last part of the preceding window
    # when any training label becomes known after the next block's forecasts start.
    def purge(earlier, later):
        lo = min(r.source.at for r in later)
        runs = {run for r in later for run in (r.target.run, r.source.run)}
        return [r for r in earlier if r.target.at < lo and r.target.run not in runs
                and r.source.run not in runs]
    train, validation, test = batches
    validation = purge(validation, test)
    if not validation:
        return None
    train = purge(train, validation + test)
    if len({r.date for r in train}) < 7 or len({r.date for r in validation}) < 2:
        return None
    return train, validation, test
