from datetime import datetime

FORBIDDEN_FEATURE_FIELDS = {
    "label", "target", "target_searches", "selected", "actual_paid_price",
    "payment_status", "booking_status", "future_booking_count", "future_revenue",
}


def assert_no_target_leakage(feature_names: list[str], target_name: str) -> None:
    lowered = {name.lower() for name in feature_names}
    forbidden = {target_name.lower(), *FORBIDDEN_FEATURE_FIELDS}
    overlap = sorted(lowered.intersection(forbidden))
    if overlap:
        raise ValueError(f"Target leakage detected in features: {', '.join(overlap)}")


def temporal_split(rows: list[dict], time_field: str, validation_start: datetime) -> tuple[list[dict], list[dict]]:
    train, validation = [], []
    for row in rows:
        timestamp = row.get(time_field)
        if not isinstance(timestamp, datetime):
            raise ValueError(f"Missing valid temporal split field: {time_field}")
        (validation if timestamp >= validation_start else train).append(row)
    if not train or not validation:
        raise ValueError("A temporal split requires records on both sides of the cutoff")
    return train, validation
