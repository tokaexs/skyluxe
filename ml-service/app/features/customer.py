from datetime import datetime, timezone


def build_customer_features(user_id: str, bookings: list[dict], payments: list[dict], cutoff: datetime) -> dict:
    """Build aggregate RFM features. The raw identifier is intentionally not returned."""
    paid = [payment for payment in payments if payment.get("status") in ("Completed", "paid")]
    amounts = [float(payment["amount"]) for payment in paid if _finite_positive(payment.get("amount"))]
    dates = [payment.get("createdAt") for payment in paid if isinstance(payment.get("createdAt"), datetime)]
    last_payment = max(dates) if dates else None
    cutoff_utc = cutoff.astimezone(timezone.utc)
    last_utc = last_payment.astimezone(timezone.utc) if last_payment else None
    return {
        "recency_days": (cutoff_utc - last_utc).days if last_utc else None,
        "completed_payment_count": len(paid),
        "observed_paid_value": sum(amounts) if amounts else None,
        "booking_count": len(bookings),
        "observation_cutoff": cutoff_utc.isoformat(),
    }


def _finite_positive(value):
    try:
        return float(value) > 0
    except (TypeError, ValueError):
        return False
