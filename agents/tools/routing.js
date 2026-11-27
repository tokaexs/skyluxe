const Flight = require('../../models/Flight');

function routeCost(route, cost) {
  let total = 0;
  for (let i = 0; i < route.length - 1; i++) {
    const leg = cost[route[i]][route[i + 1]];
    if (!Number.isFinite(leg)) return Infinity;
    total += leg;
  }
  return total;
}

function heldKarp(cost) {
  const n = cost.length;
  if (n < 2) return { route: [0], cost: 0 };
  const size = 1 << (n - 1);
  const dp = Array.from({ length: size }, () => Array(n).fill(Infinity));
  const prev = Array.from({ length: size }, () => Array(n).fill(-1));
  for (let j = 1; j < n; j++) dp[1 << (j - 1)][j] = cost[0][j];
  for (let mask = 1; mask < size; mask++) {
    for (let j = 1; j < n; j++) {
      if (!(mask & (1 << (j - 1)))) continue;
      const priorMask = mask ^ (1 << (j - 1));
      if (!priorMask) continue;
      for (let k = 1; k < n; k++) {
        if (!(priorMask & (1 << (k - 1)))) continue;
        const candidate = dp[priorMask][k] + cost[k][j];
        if (candidate < dp[mask][j]) { dp[mask][j] = candidate; prev[mask][j] = k; }
      }
    }
  }
  const full = size - 1;
  let last = -1; let best = Infinity;
  for (let j = 1; j < n; j++) if (dp[full][j] < best) { best = dp[full][j]; last = j; }
  if (!Number.isFinite(best)) return null;
  const route = [last]; let mask = full; let cur = last;
  while (cur !== 0) {
    const p = prev[mask][cur];
    if (p < 0) break;
    mask ^= 1 << (cur - 1); cur = p; route.push(cur);
  }
  route.push(0); route.reverse();
  return { route, cost: best };
}

function nearestNeighbourTwoOpt(cost) {
  const n = cost.length;
  const route = [0]; const unused = new Set(Array.from({ length: n - 1 }, (_, i) => i + 1));
  while (unused.size) {
    const current = route.at(-1);
    const next = [...unused].filter(j => Number.isFinite(cost[current][j])).sort((a, b) => cost[current][a] - cost[current][b])[0];
    if (next === undefined) return null;
    route.push(next); unused.delete(next);
  }
  let improved = true; let passes = 0;
  while (improved && passes++ < n * n) {
    improved = false;
    for (let i = 1; i < route.length - 1; i++) {
      for (let j = i + 1; j < route.length; j++) {
        const candidate = [...route.slice(0, i), ...route.slice(i, j + 1).reverse(), ...route.slice(j + 1)];
        if (routeCost(candidate, cost) < routeCost(route, cost)) {
          route.splice(0, route.length, ...candidate); improved = true;
        }
      }
    }
  }
  return { route, cost: routeCost(route, cost) };
}

module.exports = [{
  name: 'optimize_flight_route',
  description: 'Order a list of airport codes using actual future scheduled Flight records as directed edges. Compares exact Held-Karp for up to 10 stops with nearest-neighbour plus 2-opt. No route is returned if a full path cannot be found.',
  parameters: {
    required: ['airports'],
    properties: {
      airports: { type: 'array', minItems: 2, maxItems: 10, items: { type: 'string', minLength: 3, maxLength: 4, pattern: '^[A-Za-z0-9]{3,4}$' } },
      objective: { type: 'string', enum: ['time', 'price'] },
      cabin: { type: 'string', enum: ['economy', 'business', 'first'] },
      departureAfter: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }
    }
  },
  async run({ airports, objective = 'time', cabin = 'economy', departureAfter }, _ctx) {
    const codes = airports.map(a => a.toUpperCase());
    if (codes.length < 2 || codes.length > 10) return { error: 'Provide between two and ten unique airport codes.' };
    if (new Set(codes).size !== codes.length) return { error: 'Airport codes must be unique.' };
    const date = departureAfter ? new Date(`${departureAfter}T00:00:00.000Z`) : new Date();
    if (Number.isNaN(date.getTime()) || date < new Date(new Date().setUTCHours(0, 0, 0, 0))) return { error: 'Choose a valid current or future date.' };
    const records = await Flight.find({
      'departure.airport': { $in: codes }, 'arrival.airport': { $in: codes },
      'departure.time': { $gte: date }, status: 'scheduled', [`availableSeats.${cabin}`]: { $gt: 0 }
    }).select('flightNumber airline departure arrival duration price availableSeats status').populate('airline', 'airlineName name').sort({ 'departure.time': 1 }).limit(1000).lean();
    const edge = Array.from({ length: codes.length }, () => Array(codes.length).fill(Infinity));
    const edgeFlights = Array.from({ length: codes.length }, () => Array.from({ length: codes.length }, () => []));
    for (const flight of records) {
      const i = codes.indexOf(flight.departure.airport.toUpperCase());
      const j = codes.indexOf(flight.arrival.airport.toUpperCase());
      if (i < 0 || j < 0 || i === j) continue;
      const value = objective === 'time' ? Number(flight.duration) : Number(flight.price?.[cabin]);
      if (Number.isFinite(value) && value > 0) {
        edgeFlights[i][j].push(flight);
        if (value < edge[i][j]) edge[i][j] = value;
      }
    }
    for (const row of edgeFlights) for (const flights of row) flights.sort((a, b) => new Date(a.departure.time) - new Date(b.departure.time));
    const exact = heldKarp(edge);
    const approximate = nearestNeighbourTwoOpt(edge);
    if (!exact && !approximate) return { source: 'SkyLuxe Flight records', airports: codes, result: null, note: 'No complete route across all requested airports exists in the current scheduled flight records.' };
    const candidateOrders = [exact, approximate].filter(Boolean);
    const makeSchedule = candidate => {
      const airportOrder = candidate.route.map(i => codes[i]);
      const legs = [];
      let availableAfter = date;
      for (let i = 0; i < airportOrder.length - 1; i++) {
        const fromIndex = codes.indexOf(airportOrder[i]); const toIndex = codes.indexOf(airportOrder[i + 1]);
        const candidates = edgeFlights[fromIndex][toIndex].filter(f => new Date(f.departure.time) >= availableAfter);
        candidates.sort((a, b) => objective === 'time'
          ? Number(a.duration) - Number(b.duration) || new Date(a.departure.time) - new Date(b.departure.time)
          : Number(a.price?.[cabin]) - Number(b.price?.[cabin]) || new Date(a.departure.time) - new Date(b.departure.time));
        const f = candidates[0];
        if (!f) return null;
        legs.push({ from: airportOrder[i], to: airportOrder[i + 1], flightNumber: f.flightNumber, airline: f.airline?.airlineName || f.airline?.name || null, departureAt: f.departure.time, arrivalAt: f.arrival.time, durationMinutes: f.duration, listedFare: f.price?.[cabin] ?? null });
        availableAfter = new Date(new Date(f.arrival.time).getTime() + 60 * 60 * 1000);
      }
      const objectiveValue = legs.reduce((sum, leg) => sum + (objective === 'time' ? Number(leg.durationMinutes) : Number(leg.listedFare)), 0);
      return { candidate, airportOrder, legs, objectiveValue };
    };
    const scheduled = candidateOrders.map(makeSchedule).find(Boolean) || null;
    const best = scheduled?.candidate || candidateOrders[0];
    const route = (scheduled?.airportOrder || best.route.map(i => codes[i]));
    const convert = item => item ? { airportOrder: item.route.map(i => codes[i]), unconstrainedEdgeObjectiveValue: item.cost } : null;
    return {
      source: 'SkyLuxe Flight records', objective, cabin,
      algorithms: { heldKarpExact: codes.length <= 10 ? convert(exact) : null, nearestNeighbourThenTwoOpt: convert(approximate) },
      recommended: scheduled ? { airportOrder: route, legs: scheduled.legs, objectiveValue: scheduled.objectiveValue, objectiveUnit: objective === 'time' ? 'summed flight minutes' : `summed listed ${cabin} fare`, isExact: scheduled.candidate === exact, minimumConnectionBufferMinutes: 60 } : null,
      note: scheduled
        ? 'Flight schedules and fares are stored records and are not externally verified. The time objective sums flight duration; it does not minimize waiting time. This optimizer does not model delays, visas, or local ground travel.'
        : 'Neither computed airport order had a chronological flight sequence with a 60-minute connection buffer in the current records; no itinerary is proposed.'
    };
  }
}];

module.exports.heldKarp = heldKarp;
module.exports.nearestNeighbourTwoOpt = nearestNeighbourTwoOpt;
