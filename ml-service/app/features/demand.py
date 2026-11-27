from collections import defaultdict
from datetime import date, datetime, timezone


def build_daily_route_demand(search_events: list[dict]) -> list[dict]:
    """Aggregate opted-in events by route/day and use only earlier days for lag features."""
    counts = defaultdict(int)
    for event in search_events:
        props = event.get("eventProperties") or {}
        origin, destination = props.get("origin"), props.get("destination")
        occurred = event.get("timestamp")
        if not origin or not destination or not isinstance(occurred, datetime):
            continue
        day = occurred.astimezone(timezone.utc).date()
        counts[(origin.upper(), destination.upper(), day)] += 1

    by_route = defaultdict(list)
    for (origin, destination, day), count in counts.items():
        by_route[(origin, destination)].append((day, count))

    rows = []
    for (origin, destination), values in by_route.items():
        values.sort(key=lambda item: item[0])
        history = {}
        for day, count in values:
            previous = [value for past_day, value in history.items() if past_day < day]
            previous_7 = [history.get(day.fromordinal(day.toordinal() - offset), 0) for offset in range(1, 8)]
            rows.append({
                "origin": origin,
                "destination": destination,
                "date": day.isoformat(),
                "weekday": day.weekday(),
                "month": day.month,
                "lag_1_day": history.get(day.fromordinal(day.toordinal() - 1), 0),
                "lag_7_days": history.get(day.fromordinal(day.toordinal() - 7), 0),
                "rolling_7_days": sum(previous_7),
                "target_searches": count,
                "history_days_before_target": len(previous),
            })
            history[day] = count
    return rows
