import { getAuthToken } from "@/lib/api";

type ProductEventType =
  | "aircraft_recommendation_viewed"
  | "aircraft_recommendation_selected"
  | "concierge_interaction";

type ProductEvent = {
  eventType: ProductEventType;
  eventId: string;
  eventProperties?: Record<string, string | number | string[]>;
};

function getSessionReference(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const key = "skyluxe_event_session";
    let reference = window.sessionStorage.getItem(key);
    if (!reference) {
      reference = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      window.sessionStorage.setItem(key, reference);
    }
    return reference;
  } catch {
    return undefined;
  }
}

/** Send only allowlisted product-event metadata; event content is never included. */
export async function trackProductEvent(event: ProductEvent, keepalive = false): Promise<void> {
  try {
    const token = getAuthToken();
    await fetch("/api/v1/analytics/events", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ ...event, sessionReference: getSessionReference() }),
      keepalive,
    });
  } catch {
    // Event collection must not interrupt a customer journey.
  }
}
