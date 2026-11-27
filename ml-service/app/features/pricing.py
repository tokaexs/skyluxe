from datetime import date
from math import isfinite
from typing import Optional


def build_charter_price_features(record: dict) -> tuple[dict, list[str], Optional[float]]:
    """Return inputs separately from the observed paid-price target; never fill costs."""
    departure = _as_date(record.get("departure_date"))
    booking_date = _as_date(record.get("booking_date"))
    features = {
        "aircraft_model": _text(record.get("aircraft_model")),
        "route_distance_nm": _positive_number(record.get("route_distance_nm")),
        "flight_duration_hours": _positive_number(record.get("flight_duration_hours")),
        "passengers": _positive_number(record.get("passengers")),
        "booking_lead_days": (departure - booking_date).days if departure and booking_date else None,
        "departure_month": departure.month if departure else None,
        "departure_weekday": departure.weekday() if departure else None,
    }
    target = _positive_number(record.get("actual_paid_price"))
    missing = [key for key in ("aircraft_model", "actual_paid_price") if (features.get(key) if key in features else target) is None]
    missing.extend(["fuel_cost", "airport_fees", "positioning_cost", "operational_cost"])
    return features, missing, target


def _positive_number(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if isfinite(number) and number > 0 else None


def _text(value):
    return value.strip()[:80] if isinstance(value, str) and value.strip() else None


def _as_date(value):
    if isinstance(value, date):
        return value.date() if hasattr(value, "date") else value
    if isinstance(value, str):
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            return None
    return None
