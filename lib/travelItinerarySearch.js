const SERPAPI_URL = 'https://serpapi.com/search.json';
const CITY_CODES = {
  delhi: 'DEL', newdelhi: 'DEL', del: 'DEL', bengaluru: 'BLR', bangalore: 'BLR', blr: 'BLR',
  mumbai: 'BOM', bom: 'BOM', chennai: 'MAA', maa: 'MAA', hyderabad: 'HYD', hyd: 'HYD', kolkata: 'CCU', ccu: 'CCU',
  pune: 'PNQ', pnq: 'PNQ', ahmedabad: 'AMD', amd: 'AMD', jaipur: 'JAI', jai: 'JAI', kochi: 'COK', cok: 'COK',
  dubai: 'DXB', dxb: 'DXB'
};
const CITY_ALIASES = [
  ['new delhi', 'DEL'], ['delhi', 'DEL'], ['del', 'DEL'], ['bengaluru', 'BLR'], ['bangalore', 'BLR'], ['blr', 'BLR'],
  ['mumbai', 'BOM'], ['bom', 'BOM'], ['chennai', 'MAA'], ['maa', 'MAA'], ['hyderabad', 'HYD'], ['hyd', 'HYD'],
  ['kolkata', 'CCU'], ['ccu', 'CCU'], ['pune', 'PNQ'], ['pnq', 'PNQ'], ['ahmedabad', 'AMD'], ['amd', 'AMD'],
  ['jaipur', 'JAI'], ['jai', 'JAI'], ['kochi', 'COK'], ['cok', 'COK'], ['dubai', 'DXB'], ['dxb', 'DXB']
];
const CODE_CITIES = { DEL: 'Delhi', BLR: 'Bengaluru', BOM: 'Mumbai', MAA: 'Chennai', HYD: 'Hyderabad', CCU: 'Kolkata', PNQ: 'Pune', AMD: 'Ahmedabad', JAI: 'Jaipur', COK: 'Kochi', DXB: 'Dubai' };

function cleanText(value = '') { return String(value).replace(/\s+/g, ' ').trim(); }
function escapeRegex(value = '') { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function airportCode(city) {
  const text = cleanText(city);
  const parenthesizedCode = text.match(/\(([A-Za-z]{3})\)/);
  if (parenthesizedCode) return parenthesizedCode[1].toUpperCase();
  const key = text.replace(/\([^)]*\)/g, '').toLowerCase().replace(/[^a-z]/g, '');
  return CITY_CODES[key] || (/^[A-Za-z]{3}$/.test(text) ? text.toUpperCase() : null);
}
function labeledValue(text, label, stopLabels) {
  const labels = stopLabels.join('|');
  const match = text.match(new RegExp(`${label}\\s*:\\s*([\\s\\S]*?)(?=\\s+(?:${labels})\\s*:|$)`, 'i'));
  return match ? cleanText(match[1]) : '';
}

function findRoute(text) {
  const aliases = CITY_ALIASES.map(([alias]) => alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const match = String(text).match(new RegExp(`\\b(${aliases})\\b\\s+(?:to|→|-)\\s+(${aliases})\\b`, 'i'));
  if (!match) return null;
  const originCode = CITY_CODES[match[1].toLowerCase().replace(/[^a-z]/g, '')];
  const destinationCode = CITY_CODES[match[2].toLowerCase().replace(/[^a-z]/g, '')];
  if (!originCode || !destinationCode) return null;
  return { origin: CODE_CITIES[originCode], destination: CODE_CITIES[destinationCode] };
}

function findMentionedCity(text) {
  const lowerText = String(text || '').toLowerCase();
  for (const [alias, code] of CITY_ALIASES) {
    if (new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}\\b`, 'i').test(lowerText)) return CODE_CITIES[code];
  }
  return '';
}

function naturalDates(text) {
  const months = { jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11 };
  const found = [];
  const patterns = [
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:[, ]+((?:20)?\d{2}))?\b/gi,
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:[, ]+((?:20)?\d{2}))?\b/gi
  ];
  const currentYear = new Date().getFullYear();
  for (const [index, pattern] of patterns.entries()) {
    for (const match of String(text).matchAll(pattern)) {
      const day = Number(index === 0 ? match[1] : match[2]);
      const monthText = (index === 0 ? match[2] : match[1]).toLowerCase();
      const month = months[monthText];
      const rawYear = match[3];
      const year = rawYear ? Number(rawYear.length === 2 ? `20${rawYear}` : rawYear) : currentYear;
      const date = new Date(Date.UTC(year, month, day));
      if (date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day) {
        found.push(date.toISOString().slice(0, 10));
      }
    }
  }
  return [...new Set(found)].sort();
}

function parseTravelRequest(details, context = {}) {
  const text = String(details || '');
  const userContext = Array.isArray(context.userMessages) ? context.userMessages.join('\n') : String(context.userMessages || '');
  const assistantContext = Array.isArray(context.assistantMessages) ? context.assistantMessages.join('\n') : String(context.assistantMessages || '');
  const combinedContext = [userContext, text].filter(Boolean).join('\n');
  const trip = text.match(/\bTrip\s*:\s*([\p{L} .'-]+?)\s+to\s+([\p{L} .'-]+?)(?=\s+(?:long weekend|dates?\s*:|flights?\s*:|accommodation\s*:|$))/iu)
    || text.match(/\bfrom\s+([\p{L} .'-]+?)\s+to\s+([\p{L} .'-]+?)(?=\s+(?:on\s+|from\s+20\d{2}|for\s+\d+\s+days|dates?\s*:|$))/iu);
  const contextRoute = findRoute(text) || findRoute(userContext);
  const explicitDetailsDates = [...text.matchAll(/\b20\d{2}-\d{2}-\d{2}\b/g)].map(m => m[0]);
  const contextIsoDates = [...new Set([...combinedContext.matchAll(/\b20\d{2}-\d{2}-\d{2}\b/g)].map(m => m[0]))];
  let dates = explicitDetailsDates.length >= 2 ? explicitDetailsDates : contextIsoDates.slice(-2);
  let returnDateAssumed = false;
  if (dates.length < 2) {
    const userDates = naturalDates(userContext || text);
    if (userDates.length >= 2) dates = userDates;
    else if (userDates.length === 1) {
      dates = [userDates[0]];
      const durationMatch = combinedContext.match(/\b(\d+)\s*[- ]?day\b/i);
      if (durationMatch) {
        const dayCount = Math.min(30, Math.max(1, Number(durationMatch[1])));
        const candidate = new Date(`${userDates[0]}T00:00:00.000Z`);
        candidate.setUTCDate(candidate.getUTCDate() + dayCount - 1);
        dates.push(candidate.toISOString().slice(0, 10));
        returnDateAssumed = true;
      }
    } else {
      const assistantDates = naturalDates(assistantContext);
      if (assistantDates.length >= 2) dates = assistantDates;
    }
  }
  const origin = (trip && cleanText(trip[1])) || contextRoute?.origin || '';
  const destination = (trip && cleanText(trip[2])) || contextRoute?.destination || findMentionedCity(text) || findMentionedCity(userContext);
  const stops = ['Dates?', 'Flights?', 'Accommodation', 'Ground transport', 'Dining preferences', 'Special requests', 'Budget', 'Passengers', 'Travelers'];
  const missing = [];
  if (!origin || !destination || !airportCode(origin) || !airportCode(destination)) missing.push('route');
  if (dates.length < 2 || !isValidDate(dates[0]) || !isValidDate(dates[1]) || dates[1] <= dates[0]) missing.push('dates');

  const adultsMatch = combinedContext.match(/\b(?:passengers|travelers|travellers|adults)\s*:\s*(\d+)/i);
  const userText = userContext || text;
  const budgetMatch = userText.match(/(?:₹\s*|INR\s*)?(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|lakh|lac)\b/i);
  let budgetAmount = null;
  if (budgetMatch) {
    const value = Number(budgetMatch[1].replace(/,/g, ''));
    const multiplier = /^k$/i.test(budgetMatch[2]) ? 1000 : /thousand/i.test(budgetMatch[2]) ? 1000 : 100000;
    if (Number.isFinite(value) && value > 0) budgetAmount = Math.round(value * multiplier);
  }
  const budgetScope = /\bper\s+(?:person|travell?er|adult)\b/i.test(userText)
    ? 'per_person'
    : /\b(?:total|altogether|for\s+everyone)\b/i.test(userText) ? 'total' : 'unspecified';
  const readLabel = label => labeledValue(text, label, stops) || labeledValue(userContext, label, stops);
  return {
    origin, destination,
    departureDate: dates[0] || null,
    returnDate: dates[1] || null,
    returnDateAssumed,
    adults: adultsMatch ? Math.min(9, Math.max(1, Number(adultsMatch[1]))) : 1,
    adultsSpecified: Boolean(adultsMatch),
    budgetAmount,
    budgetCurrency: 'INR',
    budgetScope,
    flightPreference: readLabel('Flights?'),
    accommodationPreference: readLabel('Accommodation'),
    groundTransport: readLabel('Ground transport'),
    diningPreferences: readLabel('Dining preferences'),
    specialRequests: readLabel('Special requests'),
    missing
  };
}

function isValidDate(value) {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function serpApiSearch(params) {
  const apiKey = process.env.SERPAPI_KEY;
  if (!apiKey) return { unavailable: 'SERPAPI_KEY is not loaded by the backend. Configure it and restart the API server.' };
  const url = new URL(SERPAPI_URL);
  for (const [key, value] of Object.entries({ ...params, api_key: apiKey })) url.searchParams.set(key, String(value));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18_000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      if (response.status === 401) return { unavailable: 'SerpApi rejected the configured API key.' };
      if (response.status === 403) return { unavailable: 'SerpApi denied this key or account.' };
      if (response.status === 429) return { unavailable: 'SerpApi rate limit or search credits were reached.' };
      return { unavailable: `SerpApi could not complete the search (HTTP ${response.status}).` };
    }
    const data = await response.json();
    if (data.error) {
      const reason = String(data.error).toLowerCase();
      if (/api.?key|credential|auth/.test(reason)) return { unavailable: 'SerpApi rejected the configured API key.' };
      if (/quota|credit|rate.?limit|searches per month/.test(reason)) return { unavailable: 'SerpApi rate limit or search credits were reached.' };
      return { unavailable: 'SerpApi returned an error for this search.' };
    }
    return { data };
  } catch (error) {
    if (error?.name === 'AbortError') return { unavailable: 'The travel search timed out. Refresh to try again.' };
    return { unavailable: 'The travel search provider is temporarily unavailable.' };
  } finally {
    clearTimeout(timer);
  }
}

function mapFlights(data, cabin, direction) {
  if (!data) return [];
  const candidates = [...(data.best_flights || []), ...(data.other_flights || [])];
  const seen = new Set();
  return candidates.map(option => {
    const legs = (option.flights || []).map(leg => ({
      airline: leg.airline || null,
      flightNumber: leg.flight_number || null,
      departureAirport: leg.departure_airport?.name || null,
      departureCode: leg.departure_airport?.id || null,
      departureTime: leg.departure_airport?.time || null,
      arrivalAirport: leg.arrival_airport?.name || null,
      arrivalCode: leg.arrival_airport?.id || null,
      arrivalTime: leg.arrival_airport?.time || null,
      aircraft: leg.airplane || null
    }));
    if (!legs.length || !Number.isFinite(Number(option.price)) || Number(option.price) <= 0) return null;
    const key = legs.map(leg => leg.flightNumber || `${leg.departureCode}:${leg.departureTime}>${leg.arrivalCode}:${leg.arrivalTime}`).join('|');
    if (seen.has(key)) return null;
    seen.add(key);
    return {
      direction, cabin, price: Number(option.price), currency: data.search_parameters?.currency || 'INR',
      durationMinutes: Number(option.total_duration) || null,
      stops: Math.max(0, legs.length - 1), legs,
      source: 'Google Flights via SerpApi'
    };
  }).filter(Boolean).sort((a, b) => a.price - b.price).slice(0, 4);
}

async function searchCommercialFlights({ origin, destination, departureDate, cabin = 'economy', passengers = 1 }) {
  const originCode = airportCode(origin);
  const destinationCode = airportCode(destination);
  if (!originCode || !destinationCode) {
    return { status: 'invalid_route', source: 'Google Flights via SerpApi', count: 0, flights: [], unavailable: 'Use a supported city or three-letter airport code.' };
  }
  if (!departureDate) {
    return { status: 'date_required', source: 'Google Flights via SerpApi', count: 0, flights: [], unavailable: 'Choose a departure date to search current commercial flight options.' };
  }
  if (!isValidDate(departureDate)) {
    return { status: 'invalid_date', source: 'Google Flights via SerpApi', count: 0, flights: [], unavailable: 'Enter a valid departure date in YYYY-MM-DD format.' };
  }
  const departure = new Date(`${departureDate}T00:00:00.000Z`);
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  if (departure < today) {
    return { status: 'past_date', source: 'Google Flights via SerpApi', count: 0, flights: [], unavailable: 'The requested departure date has passed.' };
  }
  const travelClass = { economy: '1', business: '3', first: '4' }[cabin] || '1';
  const result = await serpApiSearch({
    engine: 'google_flights', gl: 'in', hl: 'en', currency: 'INR', type: '2',
    departure_id: originCode, arrival_id: destinationCode, outbound_date: departureDate,
    adults: Math.min(9, Math.max(1, Math.floor(Number(passengers) || 1))), travel_class: travelClass
  });
  if (!result.data) {
    return { status: 'provider_unavailable', source: 'Google Flights via SerpApi', count: 0, flights: [], unavailable: result.unavailable };
  }
  const flights = mapFlights(result.data, cabin, 'outbound');
  return {
    status: flights.length ? 'results' : 'no_results',
    source: 'Google Flights via SerpApi',
    snapshot: true,
    generatedAt: new Date().toISOString(),
    origin: originCode, destination: destinationCode, departureDate, cabin,
    count: flights.length, flights,
    ...(flights.length ? {} : { unavailable: 'The provider returned no flight options for this route and date. This does not mean the route has no flights on other dates.' })
  };
}

function mapHotels(data) {
  const properties = data?.properties || [];
  return properties
    .filter(hotel => hotel.type !== 'vacation rental')
    .map(hotel => ({
      name: hotel.name || null,
      address: hotel.address || null,
      description: hotel.description || null,
      class: Number(String(hotel.extracted_hotel_class ?? hotel.hotel_class ?? '').match(/\d/)?.[0])
        ? `${Number(String(hotel.extracted_hotel_class ?? hotel.hotel_class).match(/\d/)?.[0])}-star hotel`
        : 'Hotel',
      rating: Number(hotel.overall_rating) || null,
      reviewCount: Number(hotel.reviews) || null,
      amenities: Array.isArray(hotel.amenities) ? hotel.amenities.slice(0, 8) : [],
      ratePerNight: hotel.rate_per_night?.extracted_lowest ?? null,
      displayedRatePerNight: hotel.rate_per_night?.lowest || hotel.rate_per_night?.display_price || null,
      totalStayRate: hotel.total_rate?.extracted_lowest ?? null,
      displayedTotalStayRate: hotel.total_rate?.lowest || hotel.total_rate?.display_price || null,
      currency: data.search_parameters?.currency || 'INR',
      link: hotel.link || hotel.serpapi_property_details_link || null,
      source: 'Google Hotels via SerpApi'
    }))
    .filter(hotel => hotel.name)
    .slice(0, 8);
}

function mapPlaces(data) {
  return (data?.local_results || []).map(place => ({
    id: place.place_id || place.data_id || `${place.title || ''}:${place.address || ''}`,
    name: place.title || null,
    category: place.type || (place.types || []).join(', ') || null,
    address: place.address || null,
    rating: Number(place.rating) || null,
    reviewCount: Number(place.reviews) || null,
    description: place.description || null,
    openState: place.open_state || null,
    hours: place.hours || null,
    mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([place.title, place.address].filter(Boolean).join(' '))}`,
    source: 'Google Maps via SerpApi'
  })).filter(place => place.name);
}

async function buildTravelItinerary({ details, context, adults, origin, cabins = ['business', 'first'] }) {
  const trip = parseTravelRequest(details, context);
  if (origin && airportCode(origin)) trip.origin = cleanText(origin);
  const passengerCount = Math.min(9, Math.max(1, Math.floor(Number(adults) || trip.adults || 1)));
  const plan = {
    trip: { ...trip, adults: passengerCount },
    generatedAt: new Date().toISOString(),
    providers: { flights: 'pending', hotels: 'pending', places: 'pending' },
    flights: { outbound: [], return: [], errors: [] },
    hotels: [], places: [],
    unavailable: {}
  };
  const originCode = airportCode(trip.origin);
  const destinationCode = airportCode(trip.destination);
  const cabinMap = { business: '3', first: '4' };
  const selectedCabins = cabins.filter(cabin => Object.prototype.hasOwnProperty.call(cabinMap, cabin));
  const flightJobs = [];
  const canSearchOutbound = Boolean(originCode && destinationCode && trip.departureDate);
  const canSearchReturn = Boolean(originCode && destinationCode && trip.returnDate);
  for (const cabin of selectedCabins.length ? selectedCabins : ['business', 'first']) {
    for (const direction of ['outbound', 'return']) {
      if (direction === 'outbound' && !canSearchOutbound) continue;
      if (direction === 'return' && !canSearchReturn) continue;
      const params = {
        engine: 'google_flights', gl: 'in', hl: 'en', currency: 'INR', type: '2',
        departure_id: direction === 'outbound' ? originCode : destinationCode,
        arrival_id: direction === 'outbound' ? destinationCode : originCode,
        outbound_date: direction === 'outbound' ? trip.departureDate : trip.returnDate,
        adults: passengerCount, travel_class: cabinMap[cabin]
      };
      flightJobs.push(serpApiSearch(params).then(result => ({ cabin, direction, result })));
    }
  }
  const hotelSearchQuery = new RegExp(`\\b(?:near|around)\\s+(.+?)(?:\\s+in\\s+${escapeRegex(trip.destination)})?(?=[,.]|$)`, 'i').exec(details || '');
  const hotelParams = trip.departureDate && trip.returnDate && trip.destination ? {
    engine: 'google_hotels',
    q: hotelSearchQuery ? `hotels near ${cleanText(hotelSearchQuery[1])}, ${trip.destination}` : trip.destination,
    gl: destinationCode === 'DXB' ? 'ae' : 'in', hl: 'en', currency: destinationCode === 'DXB' ? 'AED' : 'INR', check_in_date: trip.departureDate,
    check_out_date: trip.returnDate, adults: passengerCount, children: 0,
    hotel_class: /luxury|premium|five[- ]star|5[- ]star/i.test(details || '') ? '5' : '3', sort_by: '3'
  } : null;
  const placeQueries = [
    `historic landmarks and museums in ${trip.destination}${destinationCode === 'DXB' ? ', UAE' : ', India'}`,
    `gardens and outdoor attractions in ${trip.destination}${destinationCode === 'DXB' ? ', UAE' : ', India'}`,
    `distinctive cultural attractions in ${trip.destination}${destinationCode === 'DXB' ? ', UAE' : ', India'}`
  ];
  const [flightResults, hotelResult, ...placeResults] = await Promise.all([
    Promise.all(flightJobs),
    hotelParams ? serpApiSearch(hotelParams) : Promise.resolve({ unavailable: 'A departure and return date are needed to search hotel rates.' }),
    ...(trip.destination ? placeQueries.map(q => serpApiSearch({ engine: 'google_maps', type: 'search', q, gl: destinationCode === 'DXB' ? 'ae' : 'in', hl: 'en' })) : [])
  ]);

  plan.providers.flights = flightResults.some(x => x.result.data) ? 'live' : (flightJobs.length ? 'unavailable' : 'blocked');
  for (const { cabin, direction, result } of flightResults) {
    if (result.data) plan.flights[direction].push(...mapFlights(result.data, cabin, direction));
    else plan.flights.errors.push(result.unavailable);
  }
  for (const direction of ['outbound', 'return']) {
    const deduped = new Map();
    for (const flight of plan.flights[direction]) {
      const key = `${flight.cabin}:${flight.legs.map(l => l.flightNumber).join('|')}`;
      if (!deduped.has(key)) deduped.set(key, flight);
    }
    plan.flights[direction] = [...deduped.values()].sort((a, b) => a.price - b.price);
  }
  if (hotelResult.data) {
    plan.providers.hotels = 'live'; plan.hotels = mapHotels(hotelResult.data);
  } else {
    plan.providers.hotels = 'unavailable'; plan.unavailable.hotels = hotelResult.unavailable;
  }
  const placeMap = new Map();
  for (const result of placeResults) {
    if (result.data) for (const place of mapPlaces(result.data)) {
      if (!placeMap.has(place.id)) placeMap.set(place.id, place);
    }
  }
  const tripDayCount = trip.departureDate && trip.returnDate
    ? Math.max(1, Math.floor((new Date(`${trip.returnDate}T00:00:00Z`) - new Date(`${trip.departureDate}T00:00:00Z`)) / 86400000) + 1)
    : 3;
  const attractionLimit = Math.min(12, Math.max(3, (tripDayCount - 2) * 3));
  plan.places = [...placeMap.values()].sort((a, b) => (b.rating || 0) - (a.rating || 0) || (b.reviewCount || 0) - (a.reviewCount || 0)).slice(0, attractionLimit);
  plan.providers.places = placeResults.some(result => result.data) ? 'live' : (trip.destination ? 'unavailable' : 'blocked');
  if (!plan.places.length) {
    plan.unavailable.places = trip.destination
      ? placeResults.map(result => result.unavailable).find(Boolean) || 'No verified attraction results were returned for these searches.'
      : 'A destination is needed to search verified attractions.';
  }
  if (!canSearchOutbound || !canSearchReturn || !plan.flights.outbound.length || !plan.flights.return.length) {
    plan.unavailable.flights = !canSearchOutbound
      ? 'A valid route and departure date are needed to search outbound fares.'
      : !canSearchReturn
        ? 'Return fares need a return date. Outbound fares are shown when available.'
        : flightResults.map(item => item.result.unavailable).find(Boolean) || 'No verified fare options were returned for one or both trip directions.';
  }
  return plan;
}

module.exports = { buildTravelItinerary, parseTravelRequest, searchCommercialFlights, airportCode };
