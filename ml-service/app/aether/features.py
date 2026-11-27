from typing import Any, Dict

FEATURE_COLUMNS = [
    "passengers",
    "required_range_km",
    "max_hourly_budget_usd",
    "capacity",
    "range_km",
    "speed_kmh",
    "hourly_rate_usd",
    "capacity_margin",
    "range_margin_ratio",
    "budget_to_rate_ratio",
    "capacity_meets_requirement",
    "range_meets_requirement",
    "budget_exceeded",
    "aircraft_category",
    "requested_category",
    "mission_type",
]
NUMERIC_FEATURES = FEATURE_COLUMNS[:13]
CATEGORICAL_FEATURES = FEATURE_COLUMNS[13:]
LABEL_CLASSES = ["suitable", "conditionally_suitable", "unsuitable"]


def _finite_number(value: Any):
    if value is None or isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number and abs(number) != float("inf") else None


def build_feature_row(request: Dict[str, Any], aircraft: Dict[str, Any]) -> Dict[str, Any]:
    """Shared raw and derived feature builder used by training and inference."""
    passengers = _finite_number(request.get("passengers"))
    required_range_km = _finite_number(request.get("required_range_km"))
    budget = _finite_number(request.get("max_hourly_budget_usd"))
    capacity = _finite_number(aircraft.get("capacity"))
    range_km = _finite_number(aircraft.get("range_km"))
    speed_kmh = _finite_number(aircraft.get("speed_kmh"))
    hourly_rate = _finite_number(aircraft.get("hourly_rate_usd"))
    capacity_margin = capacity - passengers if capacity is not None and passengers is not None else None
    range_margin_ratio = range_km / required_range_km - 1 if range_km is not None and required_range_km else None
    budget_to_rate_ratio = budget / hourly_rate if budget is not None and hourly_rate else None

    return {
        "passengers": passengers,
        "required_range_km": required_range_km,
        "max_hourly_budget_usd": budget,
        "capacity": capacity,
        "range_km": range_km,
        "speed_kmh": speed_kmh,
        "hourly_rate_usd": hourly_rate,
        "capacity_margin": capacity_margin,
        "range_margin_ratio": range_margin_ratio,
        "budget_to_rate_ratio": budget_to_rate_ratio,
        "capacity_meets_requirement": int(capacity >= passengers) if capacity is not None and passengers is not None else None,
        "range_meets_requirement": int(range_km >= required_range_km) if range_km is not None and required_range_km is not None else None,
        "budget_exceeded": int(hourly_rate > budget) if hourly_rate is not None and budget is not None else None,
        "aircraft_category": aircraft.get("category") or None,
        "requested_category": request.get("requested_category") or None,
        "mission_type": request.get("mission_type") or None,
    }


def generate_rule_label(request: Dict[str, Any], aircraft: Dict[str, Any]) -> str:
    """Transparent synthetic target rule; never called by inference."""
    passengers = _finite_number(request.get("passengers"))
    required_range = _finite_number(request.get("required_range_km"))
    capacity = _finite_number(aircraft.get("capacity"))
    range_km = _finite_number(aircraft.get("range_km"))
    rate = _finite_number(aircraft.get("hourly_rate_usd"))
    budget = _finite_number(request.get("max_hourly_budget_usd"))
    requested_category = request.get("requested_category")
    aircraft_category = aircraft.get("category")

    range_margin = range_km / required_range - 1 if range_km is not None and required_range else -1
    budget_excess = rate / budget if rate is not None and budget else 1
    category_mismatch = bool(requested_category and aircraft_category and requested_category != aircraft_category)

    if (
        capacity is None or passengers is None or capacity < passengers
        or range_margin < -0.20
        or budget is not None and rate is not None and budget_excess > 1.50
    ):
        return "unsuitable"

    if (
        capacity - passengers < 2
        or range_margin < 0.15
        or budget is not None and rate is not None and budget_excess > 0.85
        or category_mismatch
    ):
        return "conditionally_suitable"

    return "suitable"
