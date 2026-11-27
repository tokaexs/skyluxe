const SAFE_PROPERTY_KEYS = new Set([
  'recommendationId', 'aircraftIds', 'selectedAircraftId', 'aircraftId', 'flightId',
  'bookingId', 'paymentId', 'requestId', 'membershipTier', 'status', 'class',
  'origin', 'destination', 'passengers', 'purpose', 'budget', 'range', 'agent',
  'eventCount', 'queryType', 'serviceType', 'conversationId'
]);

const isValidEventProperties = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, item]) => {
    if (!SAFE_PROPERTY_KEYS.has(key)) return false;
    if (typeof item === 'string') return item.length <= 120;
    if (typeof item === 'number') return Number.isFinite(item);
    if (typeof item === 'boolean') return true;
    return Array.isArray(item) && item.length <= 30 && item.every((part) => typeof part === 'string' && part.length <= 80);
  });
};

module.exports = { SAFE_PROPERTY_KEYS, isValidEventProperties };
