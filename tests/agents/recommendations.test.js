jest.mock('../../models/Flight', () => ({ find: jest.fn() }));
jest.mock('../../models/Booking', () => ({ find: jest.fn() }));
jest.mock('../../lib/travelItinerarySearch', () => ({
  searchCommercialFlights: jest.fn()
}));

const Flight = require('../../models/Flight');
const search = require('../../lib/travelItinerarySearch');
const recommendationTool = require('../../agents/tools/recommendations')[0];

function flightQuery(rows = []) {
  const query = {
    populate: jest.fn(() => query),
    sort: jest.fn(() => query),
    limit: jest.fn(() => query),
    lean: jest.fn(async () => rows)
  };
  return query;
}

describe('commercial flight recommender fallback', () => {
  beforeEach(() => {
    Flight.find.mockReset().mockImplementation(() => flightQuery([]));
    search.searchCommercialFlights.mockReset();
  });

  it('ranks genuine provider snapshots when no stored SkyLuxe flights match', async () => {
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    search.searchCommercialFlights.mockResolvedValue({
      status: 'results', source: 'Google Flights via SerpApi', snapshot: true,
      flights: [
        { price: 7000, currency: 'INR', durationMinutes: 170, stops: 0, source: 'Google Flights via SerpApi', legs: [{ flightNumber: '6E 201', airline: 'IndiGo', departureCode: 'BLR', departureAirport: 'Bengaluru', departureTime: '08:00', arrivalCode: 'DEL', arrivalAirport: 'Delhi', arrivalTime: '10:50' }] },
        { price: 5000, currency: 'INR', durationMinutes: 220, stops: 1, source: 'Google Flights via SerpApi', legs: [{ flightNumber: 'AI 101', airline: 'Air India', departureCode: 'BLR', departureAirport: 'Bengaluru', departureTime: '09:00', arrivalCode: 'DEL', arrivalAirport: 'Delhi', arrivalTime: '12:40' }] }
      ]
    });

    const result = await recommendationTool.run({
      origin: 'BLR', destination: 'DEL', departureDate: tomorrow, cabin: 'economy', passengers: 1
    }, { userId: 'caller-id', role: 'user' });

    expect(result.source).toBe('Google Flights via SerpApi');
    expect(result.snapshot).toBe(true);
    expect(result.flights).toHaveLength(2);
    expect(result.flights[0].fitScore).toBeGreaterThan(result.flights[1].fitScore);
    expect(result.flights[0].currency).toBe('INR');
    expect(result.flights[0].scoreBreakdown).not.toHaveProperty('seats');
    expect(result.operationalReliability.observedCancellationPercent).toBeNull();
  });
});
