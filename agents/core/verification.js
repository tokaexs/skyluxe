const PrivateJet = require('../../models/PrivateJet');
const { distanceNm } = require('../tools/charterPricing');

/** Independently checks recommendation records against a fresh fleet read. */
async function verifyAircraftWorkflow({ discovery, recommendation, pricing, knownRequestConflicts, passengers, originAirport, destinationAirport }) {
  const findings = [];
  const discovered = new Map((discovery?.jets || []).map(jet => [String(jet.id), jet]));
  const ranked = recommendation?.recommendations || [];
  if (!ranked.length) {
    return { status: 'rejected', checkedAt: new Date(), findings: ['No fleet recommendation evidence was returned.'], verifiedAircraft: [] };
  }

  const ids = [...new Set([
    ...ranked.map(jet => String(jet.id)),
    ...(pricing?.listedHourlyRates || []).map(jet => String(jet.id))
  ])];
  const current = await PrivateJet.find({ _id: { $in: ids } })
    .select('name type capacity range speed hourlyRate amenities')
    .lean();
  const byId = new Map(current.map(jet => [String(jet._id), jet]));
  const verifiedAircraft = [];
  let rejected = false;
  const independentlyMeasuredDistance = originAirport && destinationAirport ? distanceNm(originAirport, destinationAirport) : null;
  if (independentlyMeasuredDistance !== null && Number(recommendation.routeDistanceNm) !== independentlyMeasuredDistance) {
    rejected = true;
    findings.push('The recommendation route-distance value does not match an independent great-circle calculation.');
  }

  for (const item of ranked) {
    const fleetRecord = byId.get(String(item.id));
    const discoveredRecord = discovered.get(String(item.id));
    if (!fleetRecord || !discoveredRecord) {
      rejected = true;
      findings.push(`Aircraft ${String(item.id)} did not resolve in both fresh fleet verification and discovery results.`);
      continue;
    }
    if (Number(fleetRecord.capacity) < passengers
      || Number(fleetRecord.capacity) !== Number(item.capacity)
      || Number(fleetRecord.range) !== Number(item.rangeNm)
      || Number(fleetRecord.hourlyRate) !== Number(item.hourlyRateUsd)
      || String(fleetRecord.name) !== String(item.name)
      || Number(discoveredRecord.capacity) !== Number(fleetRecord.capacity)
      || Number(discoveredRecord.rangeNm) !== Number(fleetRecord.range)
      || Number(discoveredRecord.hourlyRateUsd) !== Number(fleetRecord.hourlyRate)) {
      rejected = true;
      findings.push(`${fleetRecord.name} recommendation fields do not match the current fleet record or passenger requirement.`);
      continue;
    }
    const routeDistance = independentlyMeasuredDistance;
    const rangeScore = routeDistance === null ? 60 : Math.min(100, Number(fleetRecord.range) / (routeDistance * 1.1) * 100);
    const capacityScore = Math.max(60, 100 - Math.max(0, Number(fleetRecord.capacity) - passengers) * 3);
    const independentlyCalculatedFit = Math.round(capacityScore * 0.35 + rangeScore * 0.35 + 70 * 0.2 + 70 * 0.1);
    if (Number(item.fitScore) !== independentlyCalculatedFit) {
      rejected = true;
      findings.push(`${fleetRecord.name} heuristic fit score does not match an independent calculation from the current record and request.`);
      continue;
    }
    verifiedAircraft.push({
      id: String(fleetRecord._id), name: fleetRecord.name, type: fleetRecord.type,
      capacity: fleetRecord.capacity, rangeNm: fleetRecord.range,
      listedHourlyRateUsd: fleetRecord.hourlyRate, amenities: fleetRecord.amenities || [],
      heuristicFitScore: item.fitScore
    });
  }

  let pricingVerified = false;
  if (pricing?.source === 'PrivateJet records' && Array.isArray(pricing.listedHourlyRates)) {
    pricingVerified = pricing.listedHourlyRates.every(row => {
      const record = byId.get(String(row.id));
      return record && Number(record.capacity) === Number(row.capacity)
        && Number(record.hourlyRate) === Number(row.listedHourlyRateUsd);
    });
    if (!pricingVerified) findings.push('One or more displayed hourly rates did not match a fresh fleet record.');
  }

  if (!rejected) findings.push('Aircraft identity, capacity, range, and listed hourly rate match fresh PrivateJet records.');
  if (Number(knownRequestConflicts?.knownRequestConflicts) > 0) findings.push('A pending or confirmed charter request is recorded for the selected date; operations review is required.');
  findings.push('Operational availability is unverified; request-conflict checks are not a live schedule confirmation.');
  if (pricing) findings.push(pricingVerified
    ? 'Hourly rate entries match fleet records; total quote remains unavailable because duration and fees are not verified.'
    : 'Total quote is not verified.');

  return {
    status: rejected ? 'rejected' : (pricing || Number(knownRequestConflicts?.knownRequestConflicts) > 0) ? 'partially_verified' : 'verified',
    checkedAt: new Date(),
    findings,
    verifiedAircraft,
    availability: 'unverified',
    pricing: pricing ? (pricingVerified ? 'listed_rate_verified_total_unavailable' : 'unverified') : 'not_checked'
  };
}

function verifyKnowledgeResult(result) {
  const evidence = Array.isArray(result?.evidence) ? result.evidence : [];
  const cited = Array.isArray(result?.citations) ? result.citations : [];
  if (result?.status !== 'grounded') {
    return { status: evidence.length ? 'partially_verified' : 'rejected', findings: [result?.message || 'No source-grounded answer was returned.'], citations: [] };
  }
  const evidenceById = new Map(evidence.map(item => [String(item.chunkId || item.chunk_id), item]));
  const valid = cited.length > 0 && cited.every(citation => {
    const source = evidenceById.get(String(citation.chunkId || citation.chunk_id));
    return source
      && source.title === citation.title
      && source.sourceKey === citation.sourceKey
      && Number(source.version) === Number(citation.version);
  });
  return {
    status: valid ? 'verified' : 'rejected',
    findings: [valid ? 'Every returned citation resolves to retrieved indexed evidence.' : 'One or more citations do not resolve to the retrieved evidence.'],
    citations: valid ? cited : []
  };
}

module.exports = { verifyAircraftWorkflow, verifyKnowledgeResult };
