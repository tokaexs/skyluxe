jest.mock('../../models/Flight', () => ({ find: jest.fn() }));
jest.mock('../../models/Booking', () => ({ find: jest.fn() }));
jest.mock('../../lib/travelItinerarySearch', () => ({ searchCommercialFlights: jest.fn() }));

const Flight = require('../../models/Flight');
const { searchCommercialFlights } = require('../../lib/travelItinerarySearch');
const searchTool = require('../../agents/tools/flights')[0];

function flightQuery(rows = []) {
  const query = {
    populate: jest.fn(() => query),
    sort: jest.fn(() => query),
    limit: jest.fn(() => query),
    lean: jest.fn(async () => rows)
  };
  return query;
}

describe('commercial flight search tool', () => {
  beforeEach(() => {
    Flight.find.mockReset().mockImplementation(() => flightQuery([]));
    searchCommercialFlights.mockReset();
  });

  it('uses dated provider snapshots and does not turn them into stored-seat claims', async () => {
    searchCommercialFlights.mockResolvedValue({
      status: 'results', source: 'Google Flights via SerpApi', snapshot: true,
      count: 1, flights: [{ price: 5200, currency: 'INR', durationMinutes: 150, stops: 0, legs: [] }]
    });
    const departureDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const result = await searchTool.run({ origin: 'BLR', destination: 'DEL', departureDate, passengers: 1 }, { userId: 'user-1' });
    expect(result.source).toBe('Google Flights via SerpApi');
    expect(result.snapshot).toBe(true);
    expect(result.flights[0]).not.toHaveProperty('seats');
    expect(Flight.find).not.toHaveBeenCalled();
  });

  it('reports the provider limitation instead of claiming no flights exist on all dates', async () => {
    searchCommercialFlights.mockResolvedValue({
      status: 'provider_unavailable', unavailable: 'SerpApi key is not configured.', flights: []
    });
    const departureDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const result = await searchTool.run({ origin: 'BLR', destination: 'DEL', departureDate }, { userId: 'user-1' });
    expect(result.status).toBe('provider_unavailable');
    expect(result.note).toMatch(/SerpApi key is not configured/);
    expect(result.note).not.toMatch(/no flights.*all dates/i);
  });

  it('asks for a departure date before searching current provider inventory', async () => {
    searchCommercialFlights.mockResolvedValue({ status: 'date_required', unavailable: 'Choose a departure date.' });
    const result = await searchTool.run({ origin: 'BLR', destination: 'DEL' }, { userId: 'user-1' });
    expect(result.status).toBe('date_required');
    expect(result.note).toMatch(/Choose a departure date/);
  });
});
