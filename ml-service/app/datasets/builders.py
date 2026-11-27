from datetime import datetime, timezone
from app.features.demand import build_daily_route_demand
from app.features.customer import build_customer_features
from app.features.aircraft import build_aircraft_features
from app.features.pricing import build_charter_price_features
from bson import ObjectId


TRAINING_EVENT_FILTER = {
    "trainingEligible": True,
    "consent.analytics": True,
    "userId": {"$ne": None},
}


def build_recommendation_rows(db) -> list[dict]:
    events = list(db["analyticsevents"].find({
        **TRAINING_EVENT_FILTER,
        "eventCategory": {"$in": ["aircraft_recommendation_generated", "aircraft_recommendation_viewed", "aircraft_recommendation_selected"]},
    }, {"_id": 0, "eventCategory": 1, "eventProperties": 1, "timestamp": 1}))
    generated, viewed, selected = {}, set(), {}
    for event in events:
        props = event.get("eventProperties") or {}
        recommendation_id = props.get("recommendationId")
        if not recommendation_id:
            continue
        if event["eventCategory"] == "aircraft_recommendation_generated":
            generated[recommendation_id] = props
        elif event["eventCategory"] == "aircraft_recommendation_viewed":
            viewed.add(recommendation_id)
        elif event["eventCategory"] == "aircraft_recommendation_selected":
            selected[recommendation_id] = props.get("selectedAircraftId")
    fleet = {
        str(aircraft["_id"]): aircraft
        for aircraft in db["fleets"].find({}, {"_id": 1, "model": 1, "range": 1, "capacity": 1, "hourlyRate": 1, "classType": 1})
    }
    rows = []
    for recommendation_id in viewed:
        request = generated.get(recommendation_id)
        if not request:
            continue
        chosen = selected.get(recommendation_id)
        request_features = {
            "passengers": request.get("passengers"),
            "range": request.get("range"),
            "minimumRangeNm": {"short": 0, "mid": 2000, "long": 5000}.get(request.get("range")),
            "budget": request.get("budget"),
            "purpose": request.get("purpose"),
        }
        for aircraft_id in request.get("aircraftIds") or []:
            spec = fleet.get(aircraft_id)
            if not spec:
                continue
            rows.append({
                "recommendation_id": recommendation_id,
                "aircraft_id": aircraft_id,
                "features": build_aircraft_features(request_features, spec),
                "selected": aircraft_id == chosen,
                "label_quality": "weak_exposure_label",
            })
    return rows


def build_demand_rows(db) -> list[dict]:
    events = list(db["analyticsevents"].find({
        **TRAINING_EVENT_FILTER,
        "eventCategory": "flight_search",
    }, {"_id": 0, "eventProperties": 1, "timestamp": 1}))
    return build_daily_route_demand(events)


def build_customer_feature_rows(db) -> list[dict]:
    cutoff = datetime.now(timezone.utc)
    opted_in = db["users"].find({"privacy.analyticsConsent": True}, {"_id": 1})
    rows = []
    for user in opted_in:
        user_id = user["_id"]
        bookings = list(db["bookings"].find({"user": user_id, "createdAt": {"$lte": cutoff}}, {"_id": 1, "createdAt": 1, "totalPrice": 1, "status": 1}))
        payments = list(db["payments"].find({"user": user_id, "createdAt": {"$lte": cutoff}}, {"_id": 1, "createdAt": 1, "amount": 1, "status": 1}))
        row = build_customer_features(str(user_id), bookings, payments, cutoff)
        rows.append(row)
    return rows


def build_charter_pricing_rows(db) -> list[dict]:
    events = db["analyticsevents"].find({
        **TRAINING_EVENT_FILTER,
        "eventCategory": "payment_completed",
        "eventProperties.serviceType": "charter",
    }, {"_id": 0, "eventProperties": 1, "timestamp": 1})
    rows = []
    for event in events:
        props = event.get("eventProperties") or {}
        payment_id = props.get("paymentId")
        booking_id = props.get("bookingId")
        try:
            payment = db["payments"].find_one({"_id": ObjectId(payment_id), "status": "Completed", "type": "charter"}) if payment_id else None
            booking = db["bookings"].find_one({"_id": ObjectId(booking_id), "status": {"$in": ["Confirmed", "Completed"]}}) if booking_id else None
        except Exception:
            continue
        if not payment or not booking:
            continue
        legs = booking.get("legs") or []
        passenger_counts = [int(leg.get("passengers", 0)) for leg in legs]
        passengers = max(passenger_counts) if passenger_counts else len(booking.get("passengers") or [])
        record = {
            "aircraft_model": booking.get("aircraftModel"),
            "route_distance_nm": None,
            "flight_duration_hours": None,
            "passengers": passengers or None,
            "booking_date": booking.get("createdAt"),
            "departure_date": legs[0].get("date") if legs else None,
            "actual_paid_price": payment.get("amount"),
        }
        features, missing, target = build_charter_price_features(record)
        rows.append({"features": features, "missing_fields": missing, "target": target})
    return rows
