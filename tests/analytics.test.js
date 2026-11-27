jest.mock('../models/AnalyticsEvent', () => ({ create: jest.fn(async (event) => event) }));

const AnalyticsEvent = require('../models/AnalyticsEvent');
const { trackEvent, cleanProperties } = require('../lib/analytics');
const AnalyticsEventModel = jest.requireActual('../models/AnalyticsEvent');

describe('central analytics event contract', () => {
  beforeEach(() => {
    AnalyticsEvent.create.mockClear();
    process.env.EVENT_SESSION_HASH_SECRET = 'test-event-secret';
  });

  test('removes user/session linkage and properties without explicit consent', async () => {
    await trackEvent({ user: { _id: '507f1f77bcf86cd799439011', privacy: { analyticsConsent: false } } }, 'search_flights', {
      origin: 'BOM', destination: 'DXB', email: 'person@example.com'
    });
    const payload = AnalyticsEvent.create.mock.calls[0][0];
    expect(payload.eventCategory).toBe('flight_search');
    expect(payload.userId).toBeUndefined();
    expect(payload.sessionReference).toBeUndefined();
    expect(payload.trainingEligible).toBe(false);
    expect(payload.eventProperties).toEqual({});
  });

  test('links consented event to verified user and only allowlisted details', async () => {
    await trackEvent({
      user: { _id: '507f1f77bcf86cd799439011', privacy: { analyticsConsent: true } },
      get: () => undefined
    }, 'flight_search', {
      origin: 'BOM', destination: 'DXB', passengers: 2, email: 'person@example.com'
    }, { sessionReference: 'session-12345678' });
    const payload = AnalyticsEvent.create.mock.calls[0][0];
    expect(String(payload.userId)).toBe('507f1f77bcf86cd799439011');
    expect(payload.sessionReference).toMatch(/^[a-f0-9]{64}$/);
    expect(payload.trainingEligible).toBe(true);
    expect(payload.eventProperties).toEqual({ origin: 'BOM', destination: 'DXB', passengers: 2 });
  });

  test('uses a stable idempotency key and treats duplicate-key retries as accepted', async () => {
    const req = { user: { _id: '507f1f77bcf86cd799439011', privacy: { analyticsConsent: true } } };
    AnalyticsEvent.create
      .mockResolvedValueOnce({ eventId: 'first' })
      .mockRejectedValueOnce({ code: 11000 });
    const first = await trackEvent(req, 'booking_completed', { bookingId: 'booking-12345678' });
    const second = await trackEvent(req, 'booking_completed', { bookingId: 'booking-12345678' });
    expect(first).toBeTruthy();
    expect(second).toBeNull();
    expect(AnalyticsEvent.create.mock.calls[0][0].eventId)
      .toBe(AnalyticsEvent.create.mock.calls[1][0].eventId);
  });

  test('schema rejects unsafe event properties and consentless training eligibility', async () => {
    const invalidProperties = new AnalyticsEventModel({
      eventId: 'schema-test-12345678', eventType: 'flight_search', eventCategory: 'flight_search',
      eventProperties: { email: 'person@example.com' }
    });
    await expect(invalidProperties.validate()).rejects.toThrow(/unsupported or invalid fields/);

    const invalidTraining = new AnalyticsEventModel({
      eventId: 'schema-test-87654321', eventType: 'flight_search', eventCategory: 'flight_search',
      trainingEligible: true, consent: { analytics: false }
    });
    await expect(invalidTraining.validate()).rejects.toThrow(/requires explicit consent/);
  });

  test('cleaning drops nested, unapproved and overlong values', () => {
    expect(cleanProperties({ status: '  completed  ', metadata: { email: 'x' }, purpose: 'x'.repeat(200) }))
      .toEqual({ status: 'completed', purpose: 'x'.repeat(120) });
  });
});
