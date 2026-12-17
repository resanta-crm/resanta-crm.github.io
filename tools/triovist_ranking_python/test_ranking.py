import json
import unittest
from datetime import datetime, timedelta, timezone

from models import frozen_previous
from samples import Point, build_samples, moment, temporal_split
from train import analyze


START = datetime(2026, 9, 1, 6, tzinfo=timezone.utc)


def observation(index, sku=1, rank=10, *, depth=60, context="search:fixture", state="exact", features=None):
    observed_at = (START + timedelta(days=index)).isoformat()
    return {"sku": str(sku), "context": context, "run_id": f"run-{context}-{index}",
            "observed_at": observed_at, "rank": rank, "depth": depth,
            "state": state, "features": features or {}}


def corpus(start=0, stop=34):
    return [observation(t, s, (s + 7*t) % 30 + 1,
                        features={"price": (s + 7*(t + 1)) % 30 + 1, "delivery": 1})
            for t in range(start, stop) for s in range(30)]


def run(rows, previous=None):
    return analyze({"schema_version": 1, "groups": [{"group_id": "test-subgroup",
                    "observations": rows, "previous": previous}]})["groups"][0]


class ObservationTests(unittest.TestCase):
    def test_postgres_fractional_seconds_keep_tail_on_python_39(self):
        long = moment("2026-12-08T14:36:21.265080+00:00")
        self.assertEqual(moment("2026-12-08T14:36:21.26508+00:00"), long)
        self.assertEqual(moment("2026-12-08T14:36:21.26508Z"), long)
        self.assertIsNone(moment("2026-12-08T14:36:21.26508"))

    def test_explicit_censor_is_a_label_only_inside_sample_depth(self):
        x = Point("1", "fixture", "run", 0, None, 5, "outside_depth", {})
        self.assertEqual(x.top(5), 0)
        self.assertIsNone(x.top(10))
        y = Point("1", "fixture", "run", 0, None, 5, "not_found", {})
        self.assertEqual(y.top(10), 0)
        z = Point("1", "fixture", "run", 0, 3, 5, "exact", {})
        self.assertEqual(z.top(10), 1)

    def test_source_features_are_asof_and_lags_only_use_past(self):
        start = observation(0, features={"price": 100, "reviews": 5})
        before = observation(1, features={"price": 140, "reviews": 8, "rating": 5,
                                         "future_rank": 1, "sales": 12})
        before["feature_times"] = {"rating": observation(2)["observed_at"]}
        after = observation(2, features={"price": 130, "reviews": 10})
        samples, latest, quality = build_samples([start, before, after])
        self.assertEqual(quality["future_or_undated_features"], 1)
        chosen = samples[-1].values
        self.assertEqual(chosen["price"], 140)
        self.assertEqual(chosen["reviews_change_1d"], 3)
        self.assertEqual(chosen["sell_in_monthly_change"], 12)
        self.assertNotIn("rating", chosen)
        self.assertNotIn("future_rank", chosen)
        self.assertNotIn("retail_sales_1d", chosen)
        self.assertEqual(latest[-1][1]["reviews_change_1d"], 2)

    def test_censored_target_never_invents_position_and_ambiguity_breaks_pairs(self):
        a = observation(0, rank=16)
        b = observation(1, rank=None, state="outside_depth")
        ambiguous = observation(2, rank=15)
        duplicate = {**ambiguous, "rank": 16}
        other_context = observation(0, rank=12, context="category:fixture")
        last = observation(3, rank=14)
        rows, _, quality = build_samples([a, b, ambiguous, duplicate, other_context, last])
        self.assertEqual(quality["ambiguous_runs"], 1)
        self.assertEqual(quality["censored_targets"], 1)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0].target.top(10), 0)
        self.assertIsNone(rows[0].target.rank)

    def test_compare_disjoint_dates_and_runs_after_purge(self):
        rows, _, _ = build_samples(corpus())
        train, validation, holdout = temporal_split(rows)
        self.assertLess(max(r.target.at for r in train), min(r.source.at for r in validation))
        self.assertLess(max(r.target.at for r in validation), min(r.source.at for r in holdout))
        self.assertTrue({r.target.run for r in train}.isdisjoint(r.source.run for r in validation))


class ModelTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fitted = run(corpus())

    def test_two_candidates_beat_persistence_on_signal_and_provenance_is_retained(self):
        report = self.fitted
        self.assertEqual(report["status"], "model_qualified")
        families = {candidate["family"] for candidate in report["candidates"]["10"]}
        self.assertEqual(families, {"persistence", "logistic", "extra_trees"})
        k = report["metrics"]["targets"]["10"]
        self.assertEqual(k["decision"], "promoted")
        self.assertLess(k["active"]["brier"], k["baseline"]["brier"])
        self.assertGreater(k["active_gain_vs_persistence"]["ci95"][0], 0)
        self.assertLess(k["train_through"], k["holdout_from"])
        self.assertEqual(report["features"]["10"][0]["feature"], "price")
        self.assertEqual(report["features"]["10"][0]["meaning"], "model_sensitivity_association_only")
        self.assertTrue(report["forecasts"])
        self.assertTrue(all(x["scope"] == "next_observed_listing" for x in report["forecasts"]))
        json.dumps(report, allow_nan=False)

    def test_existing_model_is_kept_until_fresh_holdout_accumulates(self):
        original = self.fitted["active_model"]
        # Match the numeric normalization when Node reads and emits the same JSON.
        def standardize(value):
            if isinstance(value, dict):
                return {key: standardize(item) for key, item in value.items()}
            if isinstance(value, list):
                return [standardize(item) for item in value]
            return int(value) if isinstance(value, float) and value.is_integer() else value
        previous = standardize(original)
        self.assertIsNotNone(frozen_previous(previous, 10))
        same = run(corpus(), previous)
        self.assertEqual(same["metrics"]["targets"]["10"]["decision"],
                         "retained_waiting_for_new_holdout")
        self.assertEqual(same["active_model"]["targets"]["10"]["model_id"],
                         previous["targets"]["10"]["model_id"])
        self.assertFalse(same["forecasts"])

    def test_previous_model_reverts_after_a_genuinely_new_adverse_window(self):
        initial = self.fitted["active_model"]
        frozen = {**initial, "targets": {"10": initial["targets"]["10"]}}
        bad = [observation(t, s, (s+2*t) % 30 + 1, features={"price": 30-(s+2*t) % 30})
               for t in range(34, 64) for s in range(30)]
        res = run(corpus() + bad, frozen)
        self.assertIn(res["metrics"]["targets"]["10"]["decision"],
                      {"reverted_to_persistence", "promoted_over_previous"})
        self.assertNotEqual(res["active_model"]["targets"]["10"]["model_id"],
                            frozen["targets"]["10"]["model_id"])

    def test_small_subgroup_is_explicit_and_never_uses_another_group_model(self):
        missing = run(corpus(0, 2))
        self.assertEqual(missing["status"], "insufficient_data")
        self.assertFalse(missing["forecasts"])
        self.assertEqual(missing["active_model"]["targets"]["10"]["family"], "persistence")
        self.assertIn("14 дат", missing["reason"])


if __name__ == "__main__":
    unittest.main()
