from datetime import date, datetime, timezone
import pytest
from app.agents.routing import held_karp, nearest_neighbour_two_opt, optimize_flight_route


class FakeCursor(list):
    def sort(self, *_args, **_kwargs):
        return self

    def limit(self, _count):
        return self


class FakeCollection:
    def __init__(self, rows):
        self.rows = rows
        self.query = None

    def find(self, query, _projection):
        self.query = query
        return FakeCursor(self.rows)


class FakeDatabase(dict):
    pass


def flight(number, origin, destination, departure, arrival, minutes, fare=100):
    return {
        "flightNumber": number,
        "airline": {"airlineName": "Example Air"},
        "departure": {"airport": origin, "time": departure},
        "arrival": {"airport": destination, "time": arrival},
        "duration": minutes,
        "price": {"economy": fare, "business": fare * 2, "first": fare * 3},
        "availableSeats": {"economy": 10, "business": 2, "first": 1},
        "status": "scheduled",
    }


def test_held_karp_returns_exact_open_route_from_first_airport():
    costs = [[float("inf"), 2, 9], [float("inf"), float("inf"), 1], [float("inf"), 1, float("inf")]]
    assert held_karp(costs) == {"route": [0, 1, 2], "cost": 3}


def test_nearest_neighbour_two_opt_finds_complete_route():
    costs = [[float("inf"), 2, 9], [float("inf"), float("inf"), 1], [float("inf"), 1, float("inf")]]
    result = nearest_neighbour_two_opt(costs)
    assert result["route"] == [0, 1, 2]
    assert result["cost"] == 3


def test_route_optimizer_builds_chronological_schedule_and_connection_buffer():
    rows = [
        flight("EA101", "SIN", "BOM", datetime(2026, 11, 22, 7, tzinfo=timezone.utc), datetime(2026, 11, 22, 10, tzinfo=timezone.utc), 180),
        flight("EA202", "BOM", "DWC", datetime(2026, 11, 22, 11, tzinfo=timezone.utc), datetime(2026, 11, 22, 13, tzinfo=timezone.utc), 120),
    ]
    flights = FakeCollection(rows)
    result = optimize_flight_route(FakeDatabase(flights=flights), ["SIN", "BOM", "DWC"], departure_after=date(2026, 11, 22))
    assert result["recommended"]["airportOrder"] == ["SIN", "BOM", "DWC"]
    assert [leg["flightNumber"] for leg in result["recommended"]["legs"]] == ["EA101", "EA202"]
    assert result["recommended"]["minimumConnectionBufferMinutes"] == 60
    assert flights.query["departure.airport"]["$in"] == ["SIN", "BOM", "DWC"]


def test_route_optimizer_rejects_non_unique_or_too_short_routes():
    empty = FakeDatabase(flights=FakeCollection([]))
    with pytest.raises(ValueError, match="unique"):
        optimize_flight_route(empty, ["DEL", "DEL"])
    with pytest.raises(ValueError, match="two and ten"):
        optimize_flight_route(empty, ["DEL"])
