from __future__ import annotations

from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from math import inf, isfinite
from typing import Any


def route_cost(route: list[int], costs: list[list[float]]) -> float:
    total = 0.0
    for start, end in zip(route, route[1:]):
        leg = costs[start][end]
        if not isfinite(leg):
            return inf
        total += leg
    return total


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def held_karp(costs: list[list[float]]) -> dict[str, Any] | None:
    size_nodes = len(costs)
    if size_nodes < 2:
        return {"route": [0], "cost": 0.0}
    size = 1 << (size_nodes - 1)
    dp = [[inf] * size_nodes for _ in range(size)]
    previous = [[-1] * size_nodes for _ in range(size)]
    for node in range(1, size_nodes):
        dp[1 << (node - 1)][node] = costs[0][node]
    for mask in range(1, size):
        for node in range(1, size_nodes):
            if not mask & (1 << (node - 1)):
                continue
            prior_mask = mask ^ (1 << (node - 1))
            if not prior_mask:
                continue
            for prior in range(1, size_nodes):
                if prior_mask & (1 << (prior - 1)):
                    candidate = dp[prior_mask][prior] + costs[prior][node]
                    if candidate < dp[mask][node]:
                        dp[mask][node] = candidate
                        previous[mask][node] = prior
    full = size - 1
    last = min(range(1, size_nodes), key=lambda node: dp[full][node])
    best = dp[full][last]
    if not isfinite(best):
        return None
    route = [last]
    mask = full
    current = last
    while current:
        prior = previous[mask][current]
        if prior < 0:
            break
        mask ^= 1 << (current - 1)
        current = prior
        route.append(current)
    route.append(0)
    route.reverse()
    return {"route": route, "cost": best}


def nearest_neighbour_two_opt(costs: list[list[float]]) -> dict[str, Any] | None:
    node_count = len(costs)
    route = [0]
    unused = set(range(1, node_count))
    while unused:
        current = route[-1]
        choices = sorted((costs[current][node], node) for node in unused if isfinite(costs[current][node]))
        if not choices:
            return None
        next_node = choices[0][1]
        route.append(next_node)
        unused.remove(next_node)
    improved = True
    passes = 0
    while improved and passes < node_count * node_count:
        passes += 1
        improved = False
        for start in range(1, len(route) - 1):
            for end in range(start + 1, len(route)):
                candidate = route[:start] + list(reversed(route[start:end + 1])) + route[end + 1:]
                if route_cost(candidate, costs) < route_cost(route, costs):
                    route = candidate
                    improved = True
    return {"route": route, "cost": route_cost(route, costs)}


def optimize_flight_route(
    database,
    airports: list[str],
    objective: str = "time",
    cabin: str = "economy",
    departure_after: date | None = None,
) -> dict[str, Any]:
    codes = [code.strip().upper() for code in airports]
    if not 2 <= len(codes) <= 10:
        raise ValueError("Provide between two and ten unique airport codes.")
    if len(set(codes)) != len(codes):
        raise ValueError("Airport codes must be unique.")
    start_date = datetime.combine(departure_after or datetime.now(timezone.utc).date(), time.min, tzinfo=timezone.utc)
    query = {
        "departure.airport": {"$in": codes},
        "arrival.airport": {"$in": codes},
        "departure.time": {"$gte": start_date},
        "status": "scheduled",
        f"availableSeats.{cabin}": {"$gt": 0},
    }
    fields = {
        "flightNumber": 1, "airline": 1, "departure": 1, "arrival": 1,
        "duration": 1, "price": 1, "availableSeats": 1, "status": 1,
    }
    records = list(database["flights"].find(query, fields).sort("departure.time", 1).limit(1000))
    costs = [[inf] * len(codes) for _ in codes]
    connections: list[list[list[dict[str, Any]]]] = [[[] for _ in codes] for _ in codes]
    for flight in records:
        departure = flight.get("departure") or {}
        arrival = flight.get("arrival") or {}
        origin = str(departure.get("airport", "")).upper()
        destination = str(arrival.get("airport", "")).upper()
        if origin not in codes or destination not in codes or origin == destination:
            continue
        origin_index, destination_index = codes.index(origin), codes.index(destination)
        price = (flight.get("price") or {}).get(cabin)
        raw_cost = flight.get("duration") if objective == "time" else price
        try:
            leg_cost = float(raw_cost)
        except (TypeError, ValueError):
            continue
        if not isfinite(leg_cost) or leg_cost <= 0:
            continue
        connections[origin_index][destination_index].append(flight)
        costs[origin_index][destination_index] = min(costs[origin_index][destination_index], leg_cost)
    for row in connections:
        for flights in row:
            flights.sort(key=lambda flight: _utc((flight.get("departure") or {}).get("time") or datetime.max.replace(tzinfo=timezone.utc)))

    exact = held_karp(costs)
    approximate = nearest_neighbour_two_opt(costs)
    if not exact and not approximate:
        eligible_filter = {
            "departure.time": {"$gte": start_date},
            "status": "scheduled",
            f"availableSeats.{cabin}": {"$gt": 0},
        }
        eligible_departures = database["flights"].distinct("departure.airport", eligible_filter)
        eligible_arrivals = database["flights"].distinct("arrival.airport", eligible_filter)
        eligible_legs = list(database["flights"].aggregate([
            {"$match": eligible_filter},
            {"$group": {"_id": {"from": "$departure.airport", "to": "$arrival.airport"}, "flightCount": {"$sum": 1}}},
            {"$sort": {"_id.from": 1, "_id.to": 1}},
        ]))
        available_legs = [
            {"from": leg["_id"]["from"], "to": leg["_id"]["to"], "flightCount": leg["flightCount"]}
            for leg in eligible_legs
            if leg.get("_id", {}).get("from") and leg.get("_id", {}).get("to")
        ]
        supported_airports = sorted({
            str(code).strip().upper()
            for code in [*eligible_departures, *eligible_arrivals]
            if isinstance(code, str) and code.strip()
        })
        unsupported_airports = [code for code in codes if code not in supported_airports]
        note = (
            "No complete route across all requested airports exists in the current scheduled flight records."
        )
        if unsupported_airports:
            note += " No eligible stored flights serve " + ", ".join(unsupported_airports) + "."
        if supported_airports:
            note += " Airport codes present in eligible stored schedules for this date and cabin: " + ", ".join(supported_airports) + "."
        else:
            note += " No eligible scheduled flights with seats were found for this date and cabin."
        return {
            "source": "SkyLuxe Flight records", "airports": codes, "objective": objective, "cabin": cabin,
            "algorithms": {"heldKarpExact": None, "nearestNeighbourThenTwoOpt": None},
            "recommended": None,
            "supportedAirports": supported_airports,
            "availableLegs": available_legs,
            "unsupportedRequestedAirports": unsupported_airports,
            "note": note,
        }
    candidates = [candidate for candidate in (exact, approximate) if candidate]

    def scheduled(candidate):
        order = [codes[index] for index in candidate["route"]]
        legs = []
        available_after = start_date
        for origin, destination in zip(order, order[1:]):
            edge_flights = connections[codes.index(origin)][codes.index(destination)]
            valid = []
            for flight in edge_flights:
                departure_time = (flight.get("departure") or {}).get("time")
                if departure_time and _utc(departure_time) >= available_after:
                    valid.append(flight)
            if objective == "time":
                valid.sort(key=lambda flight: ((flight.get("duration") or inf), _utc((flight.get("departure") or {}).get("time"))))
            else:
                valid.sort(key=lambda flight: (((flight.get("price") or {}).get(cabin) or inf), _utc((flight.get("departure") or {}).get("time"))))
            if not valid:
                return None
            flight = valid[0]
            dep, arr = flight["departure"], flight["arrival"]
            airline = flight.get("airline")
            if isinstance(airline, dict):
                airline = airline.get("airlineName") or airline.get("name")
            legs.append({
                "from": origin, "to": destination, "flightNumber": flight.get("flightNumber"),
                "airline": airline, "departureAt": dep.get("time"), "arrivalAt": arr.get("time"),
                "durationMinutes": flight.get("duration"), "listedFare": (flight.get("price") or {}).get(cabin),
            })
            available_after = _utc(arr["time"]) + timedelta(minutes=60)
        objective_value = sum(float(leg["durationMinutes"] if objective == "time" else leg["listedFare"] or 0) for leg in legs)
        return {"candidate": candidate, "airportOrder": order, "legs": legs, "objectiveValue": objective_value}

    itinerary = next((result for candidate in candidates if (result := scheduled(candidate))), None)
    selected = itinerary["candidate"] if itinerary else candidates[0]

    def convert(candidate):
        if not candidate:
            return None
        return {"airportOrder": [codes[index] for index in candidate["route"]], "unconstrainedEdgeObjectiveValue": candidate["cost"]}

    recommendation = None
    if itinerary:
        recommendation = {
            "airportOrder": itinerary["airportOrder"], "legs": itinerary["legs"],
            "objectiveValue": itinerary["objectiveValue"],
            "objectiveUnit": "summed flight minutes" if objective == "time" else f"summed listed {cabin} fare",
            "isExact": selected is exact, "minimumConnectionBufferMinutes": 60,
        }
    return {
        "source": "SkyLuxe Flight records", "objective": objective, "cabin": cabin,
        "algorithms": {
            "heldKarpExact": convert(exact) if len(codes) <= 10 else None,
            "nearestNeighbourThenTwoOpt": convert(approximate),
        },
        "recommended": recommendation,
        "note": (
            "Flight schedules and fares are stored records and are not externally verified. The time objective sums flight duration, not waiting time. Delays, visas and ground travel are not modeled."
            if recommendation else
            "No chronological schedule with the required 60-minute connection buffer could be built from the stored records. No itinerary is proposed."
        ),
    }
