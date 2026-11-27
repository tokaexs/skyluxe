const reliability = require('../../agents/tools/flightReliability');
const { route } = require('../../agents/orchestrator');
const registry = require('../../agents/registry');

describe('commercial flight reliability agent', () => {
  it('withholds percentages while outcome provenance is unverified', () => {
    const rows = Array.from({ length: 40 }, (_, index) => ({ status: index < 3 ? 'cancelled' : 'completed' }));
    const result = reliability.summarizeOutcomes(rows);
    expect(result.status).toBe('unverified_provenance');
    expect(result.observedCancellationRate).toBeNull();
  });

  it('withholds percentages when the minimum verified sample is not met', () => {
    const result = reliability.summarizeOutcomes(
      [{ status: 'completed' }, { status: 'cancelled' }],
      { provenanceVerified: true }
    );
    expect(result.status).toBe('insufficient_history');
    expect(result.observedCancellationRate).toBeNull();
  });

  it('reports only an observed rate once verified history meets the minimum', () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({ status: index === 0 ? 'cancelled' : 'completed' }));
    const result = reliability.summarizeOutcomes(rows, { provenanceVerified: true });
    expect(result.status).toBe('historical_rate_available');
    expect(result.observedCancellationRate).toBeCloseTo(1 / 30, 4);
  });

  it('routes cancellation/reliability requests to its specialist and recommendation asks to the recommender', () => {
    expect(route('What are the cancellation chances for my flight?', { role: 'user' }, [])).toBe('flight_reliability');
    expect(route('Recommend commercial flights Delhi to Bengaluru', { role: 'user' }, [])).toBe('flight_recommendation');
    expect(registry.get('get_commercial_flight_reliability')).toBeDefined();
    expect(registry.get('search_commercial_flights')).toBeDefined();
    expect(route('all', { role: 'user' }, [{ role: 'assistant', agent: 'flight_recommendation' }])).toBe('itinerary_planner');
  });
});
