from datetime import datetime, timedelta, timezone

import pytest

from app.datasets.quality import validate_rows
from app.datasets.splitting import assert_no_target_leakage, temporal_split
from app.evaluation.metrics import regression_metrics
from app.features.aircraft import build_aircraft_features
from app.features.customer import build_customer_features
from app.features.demand import build_daily_route_demand
from app.features.pricing import build_charter_price_features
from app.lifecycle.registry import STATUSES, TRANSITIONS


def test_feature_builders_keep_missing_values_and_identifiers_out():
    features = build_aircraft_features({"passengers": 4}, {"capacity": 8, "hourlyRate": None})
    assert features["capacity_surplus"] == 4
    assert features["hourly_rate"] is None

    cutoff = datetime(2026, 1, 10, tzinfo=timezone.utc)
    customer = build_customer_features("private-id", [], [], cutoff)
    assert "private-id" not in str(customer)
    assert "target_label" not in customer

    price, missing, target = build_charter_price_features({"actual_paid_price": None})
    assert "actual_paid_price" not in price
    assert target is None
    assert "fuel_cost" in missing


def test_demand_features_use_prior_days_only():
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    rows = build_daily_route_demand([
        {"timestamp": start, "eventProperties": {"origin": "JFK", "destination": "LHR"}},
        {"timestamp": start + timedelta(days=1), "eventProperties": {"origin": "JFK", "destination": "LHR"}},
    ])
    assert rows[0]["lag_1_day"] == 0
    assert rows[1]["lag_1_day"] == 1
    assert rows[1]["target_searches"] == 1


def test_quality_and_temporal_split_reject_duplicates_and_leakage():
    quality = validate_rows([{"id": 1, "label": 1}, {"id": 1, "label": 0}], ("id", "label"), ("id",))
    assert quality["duplicate_keys"] == 1
    assert not quality["valid"]

    split_time = datetime(2026, 1, 3, tzinfo=timezone.utc)
    train, validation = temporal_split([
        {"date": datetime(2026, 1, 1, tzinfo=timezone.utc), "target": 1},
        {"date": datetime(2026, 1, 2, tzinfo=timezone.utc), "target": 2},
        {"date": split_time, "target": 3},
    ], "date", split_time)
    assert max(row["date"] for row in train) < min(row["date"] for row in validation)
    with pytest.raises(ValueError, match="Target leakage"):
        assert_no_target_leakage(["target_searches"], "target_searches")


def test_metrics_are_computed_only_from_supplied_observations():
    assert regression_metrics([2, 4], [1, 5])["mae"] == 1
    assert set(STATUSES) == {"not_trained", "insufficient_data", "queued", "training", "trained", "evaluation_failed", "deployed", "deprecated", "trained_synthetic_prototype"}
    assert "training" in TRANSITIONS["queued"]
    assert "deployed" in TRANSITIONS
