from collections.abc import Iterable


def validate_rows(rows: Iterable[dict], required_fields: tuple[str, ...], key_fields: tuple[str, ...]) -> dict:
    materialized = list(rows)
    missing = {field: 0 for field in required_fields}
    duplicate_keys = set()
    seen = set()
    invalid = 0
    for row in materialized:
        for field in required_fields:
            if row.get(field) is None or row.get(field) == "":
                missing[field] += 1
        key = tuple(row.get(field) for field in key_fields)
        if any(value is None for value in key):
            invalid += 1
        elif key in seen:
            duplicate_keys.add(key)
        else:
            seen.add(key)
    return {
        "row_count": len(materialized),
        "missing_fields": missing,
        "duplicate_keys": len(duplicate_keys),
        "invalid_keys": invalid,
        "valid": bool(materialized) and not any(missing.values()) and not duplicate_keys and invalid == 0,
    }
