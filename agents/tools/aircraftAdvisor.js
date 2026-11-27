const PrivateJet = require('../../models/PrivateJet');
const CharterRequest = require('../../models/CharterRequest');

// Airport coordinates align with the main India and Gulf markets shown in the app.
const AIRPORTS = {
  DEL: [28.5562, 77.1], BLR: [13.1986, 77.7066], BOM: [19.0896, 72.8656],
  HYD: [17.2403, 78.4294], MAA: [12.9941, 80.1709], CCU: [22.6547, 88.4467],
  GOI: [15.3808, 73.8314], GOX: [15.7667, 73.8667], COK: [10.1556, 76.4019],
  DXB: [25.2532, 55.3657], DWC: [24.896, 55.1614], AUH: [24.433, 54.6511],
  DOH: [25.2731, 51.6081], MCT: [23.5933, 58.2844], LHR: [51.47, -0.4543],
  JFK: [40.6413, -73.7781], LAX: [33.9416, -118.4085], SIN: [1.3644, 103.9915],
  HKG: [22.308, 113.9185], NRT: [35.772, 140.3929]
};

function routeNm(from, to) {
  const a = AIRPORTS[from]; const b = AIRPORTS[to];
  if (!a || !b) return null;
  const rad = d => d * Math.PI / 180;
  const dLat = rad(b[0] - a[0]); const dLon = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 3440.065 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

module.exports = [{
  name: 'recommend_aircraft',
  description: 'Rank actual PrivateJet fleet records with an explainable heuristic based on passenger fit, listed range versus airport route, hourly-rate budget, and requested amenities. Checks known pending/confirmed charter request conflicts when a date is given. Fit is not a probability or live availability.',
  parameters: {
    required: ['passengers'],
    properties: {
      passengers: { type: 'integer', minimum: 1, maximum: 60 },
      originAirport: { type: 'string', pattern: '^[A-Za-z]{3,4}$' },
      destinationAirport: { type: 'string', pattern: '^[A-Za-z]{3,4}$' },
      date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      maxHourlyRate: { type: 'number', minimum: 1 },
      amenities: { type: 'array', maxItems: 6, items: { type: 'string', maxLength: 40 } }
    }
  },
  async run({ passengers, originAirport, destinationAirport, date, maxHourlyRate, amenities = [] }) {
    const jets = await PrivateJet.find({ capacity: { $gte: passengers } }).sort({ hourlyRate: 1 }).limit(100).lean();
    const distance = originAirport && destinationAirport ? routeNm(originAirport.toUpperCase(), destinationAirport.toUpperCase()) : null;
    const requiredRangeNm = distance === null ? null : distance * 1.1;
    const results = await Promise.all(jets.map(async jet => {
      const capacityScore = Math.max(60, 100 - Math.max(0, jet.capacity - passengers) * 3);
      const rangeScore = requiredRangeNm === null ? 60 : Math.min(100, (Number(jet.range) / requiredRangeNm) * 100);
      const budgetScore = maxHourlyRate ? Math.min(100, maxHourlyRate / Number(jet.hourlyRate) * 100) : 70;
      const amenityMatches = amenities.filter(need => (jet.amenities || []).some(got => String(got).toLowerCase().includes(need.toLowerCase()))).length;
      const amenityScore = amenities.length ? (amenityMatches / amenities.length) * 100 : 70;
      const fitScore = Math.round(capacityScore * 0.35 + rangeScore * 0.35 + budgetScore * 0.2 + amenityScore * 0.1);
      const knownRequestConflicts = date ? await CharterRequest.countDocuments({ jetId: jet._id, 'departure.date': date, status: { $in: ['pending', 'confirmed'] } }) : null;
      const reasons = [`Capacity: ${jet.capacity} seats for ${passengers} passengers.`, `Listed hourly rate: $${Number(jet.hourlyRate).toLocaleString('en-US')}.`];
      if (requiredRangeNm !== null) reasons.push(Number(jet.range) >= requiredRangeNm ? `Listed range ${jet.range} nm meets the route distance plus 10% planning buffer.` : `Listed range ${jet.range} nm is below the route distance plus 10% planning buffer.`);
      else reasons.push('Route distance could not be checked; supported airport coordinates were not supplied.');
      if (amenities.length) reasons.push(`${amenityMatches} of ${amenities.length} requested amenities matched listed fleet details.`);
      if (knownRequestConflicts !== null) reasons.push(knownRequestConflicts ? `${knownRequestConflicts} known pending/confirmed request conflict(s) on the date; operations review required.` : 'No matching pending/confirmed request found; this does not confirm availability.');
      return { id: String(jet._id), name: jet.name, type: jet.type, capacity: jet.capacity, rangeNm: jet.range, hourlyRateUsd: jet.hourlyRate, amenities: jet.amenities || [], fitScore, scoreType: 'deterministic heuristic, not probability', knownRequestConflicts, reasons };
    }));
    return {
      source: 'PrivateJet and CharterRequest records',
      scoringMethod: 'capacity 35%, route range 35%, hourly budget 20%, amenity match 10%',
      routeDistanceNm: distance === null ? null : Math.round(distance),
      recommendations: results.sort((a, b) => b.fitScore - a.fitScore || a.hourlyRateUsd - b.hourlyRateUsd).slice(0, 8),
      note: 'This is a fleet fit heuristic and known request-conflict check only. It does not confirm operational aircraft availability or provide a charter quote.'
    };
  }
}];
