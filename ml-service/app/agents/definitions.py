"""Python-owned SkyLuxe agent catalog, intent routing and safety instructions."""
from __future__ import annotations

import re

AGENTS = {
    "concierge": {"label": "Concierge", "tools": ["ask_multiple_choice", "search_jets", "search_commercial_flights", "get_my_profile", "list_my_requests", "propose_concierge_request", "propose_charter_request"], "instruction": "For dated commercial flight requests, search before replying. External results are fare snapshots, never bookings. Ask one multiple-choice question at a time."},
    "aircraft_advisor": {"label": "Aircraft Advisor", "tools": ["recommend_aircraft", "search_jets", "check_jet_request_conflicts", "get_my_profile", "search_oracle_knowledge"], "instruction": "Recommend only returned fleet records. Explain scores as deterministic heuristics. Conflicts are not availability."},
    "flight_recommendation": {"label": "Flight Recommendation", "tools": ["ask_multiple_choice", "recommend_commercial_flights", "get_commercial_flight_reliability", "search_commercial_flights", "get_my_booking_history", "get_my_profile"], "instruction": "Use flight tools for route and date searches. Never call a fit score or unverified history a probability."},
    "flight_reliability": {"label": "Commercial Flight Reliability", "tools": ["get_commercial_flight_reliability", "search_commercial_flights"], "instruction": "Report verified historical rates only; withhold percentages when provenance or sample size is insufficient."},
    "itinerary_planner": {"label": "Itinerary Planner", "tools": ["ask_multiple_choice", "search_commercial_flights", "get_my_profile", "propose_concierge_request"], "instruction": "Search dated flights first. Collect missing itinerary details one multiple-choice question at a time. Approval opens the separate itinerary page; it does not book travel."},
    "route_optimizer": {"label": "Route Optimizer", "tools": ["ask_multiple_choice", "optimize_flight_route"], "instruction": "Use only stored scheduled-flight records and the 60-minute connection check. Do not model visas, delays or ground travel."},
    "destination_intelligence": {"label": "Destination Intelligence", "tools": ["get_supported_destinations", "get_my_passport_summary", "get_my_profile"], "instruction": "Recommend only destinations present in tool results."},
    "membership_advisor": {"label": "Membership Advisor", "tools": ["get_membership_options", "get_my_profile"], "instruction": "Use listed plan prices and benefits. Do not predict upgrade probability."},
    "experiences_concierge": {"label": "Experiences and Lounge Concierge", "tools": ["ask_multiple_choice", "get_my_profile", "propose_concierge_request"], "instruction": "Do not imply venue inventory exists. Prepare requests only for member approval."},
    "disruption_assistant": {"label": "Disruption Assistant", "tools": ["get_my_disruptions", "search_commercial_flights", "list_my_requests"], "instruction": "Use only caller-owned bookings. Alternatives are external snapshots or stored records; never rebook."},
    "seat_advisor": {"label": "Seat Advisor", "tools": ["get_my_seat_inventory", "search_commercial_flights"], "instruction": "Only cabin-level inventory is supported; seat maps and specific seat assignments are unavailable."},
    "rewards_wallet_advisor": {"label": "Rewards and Wallet Advisor", "tools": ["get_my_rewards_options", "get_my_profile"], "instruction": "Use actual catalog requirements and the signed-in balance. Do not invent savings or expiry."},
    "support_policy": {"label": "Support and Policy Agent", "tools": ["get_cancellation_policy", "get_my_invoices_and_refunds", "list_my_requests", "get_my_booking_history", "search_oracle_knowledge"], "instruction": "Answer from caller-owned records or returned approved policy sources only. Cite knowledge sources; say when unavailable."},
    "security_sentinel": {"label": "Security Sentinel", "tools": ["get_my_security_summary"], "instruction": "Summarize caller-owned security counts only. Do not reveal IP/device strings or modify accounts."},
    "passport_coach": {"label": "Passport Coach", "tools": ["get_my_passport_summary", "get_supported_destinations"], "instruction": "Use caller-owned passport facts and supported destinations only."},
    "demand_agent": {"label": "Demand Agent", "admin_only": True, "tools": ["get_observed_route_demand"], "instruction": "Report recorded search counts only, never forecasts."},
    "pricing_agent": {"label": "Pricing Agent", "admin_only": True, "tools": ["get_pricing_and_capacity_snapshot"], "instruction": "Report stored fare/capacity snapshots only; no price recommendations."},
    "operations_agent": {"label": "Operations Agent", "admin_only": True, "tools": ["get_observed_flight_operations"], "instruction": "Report stored status only, not live operations or predicted risk."},
    "fleet_route_agent": {"label": "Fleet and Route Agent", "admin_only": True, "tools": ["get_fleet_request_activity"], "instruction": "Report fleet records and request counts only."},
    "customer_insights_agent": {"label": "Customer Insights Agent", "admin_only": True, "tools": ["get_aggregate_customer_snapshot"], "instruction": "Aggregate counts only; no customer identity or propensity predictions."},
    "executive_agent": {"label": "Executive Agent", "admin_only": True, "tools": ["get_observed_route_demand", "get_pricing_and_capacity_snapshot", "get_observed_flight_operations", "get_fleet_request_activity", "get_aggregate_customer_snapshot", "get_recorded_revenue_snapshot", "evaluate_aircraft_recommendation_feedback"], "instruction": "Use relevant admin read tools and cite their sources. No forecasts, profitability or customer scores."},
}

INTENTS = [
    ("itinerary_planner", re.compile(r"\b(itinerary|itenary|itnerary|travel plan|trip plan|budget trip)\b", re.I)),
    ("aircraft_advisor", re.compile(r"\b(jet|aircraft|private fleet|private jet)\b", re.I)),
    ("flight_reliability", re.compile(r"\b(flight reliability|reliability of .*flight|flight reliable|cancellation chances?|chance .*cancel|cancel(?:lation)? risk|on.?time rate|on time reliability)\b", re.I)),
    ("flight_recommendation", re.compile(r"\b(commercial flights?|airline|flight recommendation|recommend flights?|find flights?)\b", re.I)),
    ("route_optimizer", re.compile(r"\b(route optimizer|optimi[sz]e.*route|multiple cities|multi.city)\b", re.I)),
    ("destination_intelligence", re.compile(r"\b(destination|where should i go|passport stamp)\b", re.I)),
    ("membership_advisor", re.compile(r"\b(membership|upgrade tier|membership plan)\b", re.I)),
    ("experiences_concierge", re.compile(r"\b(lounge|dining|restaurant|ground transport|experience)\b", re.I)),
    ("disruption_assistant", re.compile(r"\b(delayed|cancelled|disruption|rebook)\b", re.I)),
    ("seat_advisor", re.compile(r"\b(seat|window seat|aisle seat|legroom)\b", re.I)),
    ("rewards_wallet_advisor", re.compile(r"\b(reward|points|coupon|wallet|skycoins)\b", re.I)),
    ("support_policy", re.compile(r"\b(refund|cancellation|baggage|policy|invoice)\b", re.I)),
    ("security_sentinel", re.compile(r"\b(security|new device|login alert)\b", re.I)),
    ("passport_coach", re.compile(r"\b(passport|countries visited|achievement)\b", re.I)),
]


def route_agent(message: str, role: str = "user", history: list[dict] | None = None) -> str:
    if role in ("admin", "executive"):
        admin_intents = [
            ("demand_agent", r"\b(demand|search volume|popular routes|top destinations|destination searches)\b"),
            ("pricing_agent", r"\b(pric(e|ing)|fare|load factor)\b"),
            ("operations_agent", r"\b(operation|delay|shift briefing)\b"),
            ("fleet_route_agent", r"\b(fleet|utili[sz]ation|route profitability|charter requests|reposition)\b"),
            ("customer_insights_agent", r"\b(customer segment|customer counts|churn|lifetime value|loyalty)\b"),
        ]
        for name, pattern in admin_intents:
            if re.search(pattern, message, re.I):
                return name
        if re.search(r"\b(revenue|payment totals?|aris|executive|capacity)\b", message, re.I):
            return "executive_agent"
    for name, pattern in INTENTS:
        if pattern.search(message):
            return name
    previous = next((turn for turn in reversed(history or []) if turn.get("role") == "assistant" and turn.get("agent") in AGENTS), None)
    if re.fullmatch(r"\s*(all|everything|all of them|all of it)\s*[.!]?\s*", message, re.I) and previous and previous.get("agent") == "flight_recommendation":
        return "itinerary_planner"
    if previous and (not AGENTS[previous["agent"]].get("admin_only") or role == "admin"):
        return previous["agent"]
    return "executive_agent" if role == "admin" else "concierge"
