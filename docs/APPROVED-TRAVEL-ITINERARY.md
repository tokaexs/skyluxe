# Approved travel itinerary flow

Approving a `travel_planning` concierge proposal creates a user-scoped `ConciergeRequest`. The chat then navigates to `/concierge/itinerary?requestId=...`. The page loads `GET /api/v1/concierge/requests/:id/itinerary`; the route verifies the request belongs to the signed-in user before reading its details or searching public inventory.

## Live search source

Set `SERPAPI_KEY` in the server environment to enable Google Flights, Google Hotels, and Google Maps search through SerpApi. Dated commercial flight searches in the concierge chat also use the same configured Google Flights provider. Add the key to the deployment secret store; `.env.example` contains a placeholder only. The approved itinerary search adapter does not use the legacy flight seeder, which derives unobserved cabin prices and seat counts.

- Flights: separately searches actual one-way business and first-class results for outbound and return dates. Each shown fare is the returned one-way fare; no return total is invented.
- Hotels: asks for 3-star properties for the exact stay dates and traveler count. Only properties with a reported 3-star class are shown. Rates are provider snapshots, not guaranteed offers.
- Places: searches Google Maps in three categories and removes duplicates by place ID (or name/address fallback). Names, types, ratings and addresses come from provider results. Opening hours and travel time still need to be checked.
- Ground transport, food and cabin requests are surfaced as member preferences sent to concierge operations. The page does not claim these services are confirmed.

The itinerary API recovers route, date, duration, budget mention, and labeled preferences from the user-owned chat that produced the approved request when the request summary omitted them. A return date inferred from a stated trip length is visibly marked as an assumption. The request defaults to one adult only if no count was included; the page says so and allows the member to change the count and refresh search results. If a route, valid date range, provider key, or provider results are missing, the page displays the specific unavailable state rather than sample data.

Provider documentation: [Google Flights API](https://serpapi.com/google-flights-api), [Google Hotels API](https://serpapi.com/google-hotels-api), and [Google Maps API](https://serpapi.com/google-maps-api).
