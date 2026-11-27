from math import isfinite


def build_aircraft_features(request: dict, aircraft: dict) -> dict:
    """Create specification-only recommendation features; no user identity or outcome is included."""
    passengers = _positive_number(request.get("passengers"))
    capacity = _positive_number(aircraft.get("capacity"))
    hourly_rate = _positive_number(aircraft.get("hourlyRate"))
    range_nm = _parse_range(aircraft.get("range"))
    return {
        "passengers": passengers,
        "capacity": capacity,
        "capacity_surplus": capacity - passengers if capacity is not None and passengers is not None else None,
        "range_nm": range_nm,
        "minimum_range_nm": request.get("minimumRangeNm"),
        "hourly_rate": hourly_rate,
        "aircraft_class": aircraft.get("classType"),
        "purpose": request.get("purpose"),
        "budget_band": request.get("budget"),
    }


def _positive_number(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if isfinite(number) and number > 0 else None


def _parse_range(value):
    if not isinstance(value, str):
        return _positive_number(value)
    digits = "".join(character for character in value.replace(",", "") if character.isdigit() or character == ".")
    return _positive_number(digits)
