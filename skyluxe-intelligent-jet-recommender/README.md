# SkyLuxe Intelligent Jet Recommendation patch

## Apply
From the SkyLuxe project root, copy the four included files into the matching paths, replacing the existing files.

Your existing `server.js` already mounts `routes/jets.js` at `/api/v1/jets`; no server change is needed.

## Changes
- `POST /api/v1/jets/recommend` ranks aircraft from the MongoDB `Fleet` collection.
- `GET /api/v1/jets` is proxied through a new Next.js route for the advisor and detail page.
- The Aircraft Fleet Advisor now calls the API instead of using its hardcoded aircraft database and fixed scores.
- The fleet detail page loads current aircraft data from MongoDB and retains its existing static fallback if the API is unavailable.
- Recommendation result links use model slugs, and the detail page resolves them against the live Fleet collection.

## Scoring transparency
The score is a deterministic weighted compatibility heuristic: capacity 30%, range 35%, budget 20%, purpose 15%. It is not a trained ML model, probability, live availability check, or operational range guarantee. The wizard's passenger bands are interpreted as minimum seat requirements (1, 5, and 13 seats).
