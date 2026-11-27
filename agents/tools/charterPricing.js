const PrivateJet = require('../../models/PrivateJet');

const AIRPORTS = {
  DEL: [28.5562, 77.1], BOM: [19.0896, 72.8656], BLR: [13.1986, 77.7066],
  DXB: [25.2532, 55.3657], DWC: [24.896, 55.1614], AUH: [24.433, 54.6511],
  DOH: [25.2731, 51.6081], MCT: [23.5933, 58.2844], LHR: [51.47, -0.4543],
  JFK: [40.6413, -73.7781], SIN: [1.3644, 103.9915], HKG: [22.308, 113.9185]
};

function distanceNm(origin, destination) {
  const from = AIRPORTS[String(origin).toUpperCase()];
  const to = AIRPORTS[String(destination).toUpperCase()];
  if (!from || !to) return null;
  const rad = value => value * Math.PI / 180;
  const dLat = rad(to[0] - from[0]);
  const dLon = rad(to[1] - from[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(from[0])) * Math.cos(rad(to[0])) * Math.sin(dLon / 2) ** 2;
  return Math.round(3440.065 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)));
}

module.exports = [{
  name: 'get_charter_pricing_basis',
  description: 'Read actual listed hourly rates for fleet aircraft that fit the requested passenger count and calculate great-circle distance for a supported airport route. This is pricing context, not a total quote; flight duration, repositioning, fees and provider confirmation are not available.',
  parameters: {
    required: ['passengers', 'originAirport', 'destinationAirport'],
    properties: {
      passengers: { type: 'integer', minimum: 1, maximum: 60 },
      originAirport: { type: 'string', pattern: '^[A-Za-z]{3}$' },
      destinationAirport: { type: 'string', pattern: '^[A-Za-z]{3}$' }
    }
  },
  async run({ passengers, originAirport, destinationAirport }) {
    const [aircraft, routeDistanceNm] = await Promise.all([
      PrivateJet.find({ capacity: { $gte: passengers } }).select('name type capacity range speed hourlyRate').sort({ hourlyRate: 1 }).limit(30).lean(),
      Promise.resolve(distanceNm(originAirport, destinationAirport))
    ]);
    return {
      source: 'PrivateJet records',
      route: { originAirport: originAirport.toUpperCase(), destinationAirport: destinationAirport.toUpperCase(), greatCircleDistanceNm: routeDistanceNm },
      status: 'incomplete_quote_basis',
      listedHourlyRates: aircraft.map(jet => ({ id: String(jet._id), name: jet.name, capacity: jet.capacity, rangeNm: jet.range, listedHourlyRateUsd: jet.hourlyRate })),
      unavailableInputs: ['verified flight duration', 'repositioning cost', 'airport and handling fees', 'taxes and permits', 'operator-confirmed quote'],
      note: 'Stored hourly rates and great-circle distance do not determine a total charter price. No total is estimated without a verified duration and fee basis.'
    };
  }
}];

module.exports.distanceNm = distanceNm;
