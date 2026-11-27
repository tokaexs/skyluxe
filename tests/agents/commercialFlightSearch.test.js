const originalFetch = global.fetch;
const originalKey = process.env.SERPAPI_KEY;
const { searchCommercialFlights, airportCode } = require('../../lib/travelItinerarySearch');

describe('commercial flight provider search', () => {
  afterEach(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.SERPAPI_KEY;
    else process.env.SERPAPI_KEY = originalKey;
  });

  it('resolves city and parenthesized airport names', () => {
    expect(airportCode('Bangalore')).toBe('BLR');
    expect(airportCode('Bengaluru (BLR)')).toBe('BLR');
    expect(airportCode('Delhi (DEL)')).toBe('DEL');
  });

  it('searches Google Flights for the requested route and date and returns a labeled snapshot', async () => {
    process.env.SERPAPI_KEY = 'test-serpapi-key';
    const departureDate = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        search_parameters: { currency: 'INR' },
        best_flights: [{
          price: 5820,
          total_duration: 165,
          flights: [{
            airline: 'IndiGo', flight_number: '6E 201',
            departure_airport: { name: 'Kempegowda International Airport', id: 'BLR', time: '2026-11-20 08:10' },
            arrival_airport: { name: 'Indira Gandhi International Airport', id: 'DEL', time: '2026-11-20 10:55' }
          }]
        }]
      })
    });

    const result = await searchCommercialFlights({
      origin: 'Bengaluru', destination: 'Delhi', departureDate, cabin: 'economy', passengers: 1
    });

    expect(result).toMatchObject({ status: 'results', source: 'Google Flights via SerpApi', snapshot: true, count: 1 });
    expect(result.flights[0]).toMatchObject({ price: 5820, currency: 'INR', durationMinutes: 165, stops: 0 });
    const requestedUrl = new URL(global.fetch.mock.calls[0][0]);
    expect(requestedUrl.searchParams.get('departure_id')).toBe('BLR');
    expect(requestedUrl.searchParams.get('arrival_id')).toBe('DEL');
    expect(requestedUrl.searchParams.get('outbound_date')).toBe(departureDate);
  });

  it('asks for a date before searching current flight inventory', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    const result = await searchCommercialFlights({ origin: 'BLR', destination: 'DEL' });
    expect(result.status).toBe('date_required');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
