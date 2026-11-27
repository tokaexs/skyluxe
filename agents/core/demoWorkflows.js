const { executePlan, registeredToolDispatcher } = require('./supervisor');
const { verifyAircraftWorkflow } = require('./verification');
const llm = require('./llm');

const AIRPORTS = {
  'new delhi': { city: 'Delhi', code: 'DEL' }, delhi: { city: 'Delhi', code: 'DEL' }, del: { city: 'Delhi', code: 'DEL' },
  mumbai: { city: 'Mumbai', code: 'BOM' }, bombay: { city: 'Mumbai', code: 'BOM' }, bom: { city: 'Mumbai', code: 'BOM' },
  bengaluru: { city: 'Bengaluru', code: 'BLR' }, bangalore: { city: 'Bengaluru', code: 'BLR' }, blr: { city: 'Bengaluru', code: 'BLR' },
  dubai: { city: 'Dubai', code: 'DXB' }, dxb: { city: 'Dubai', code: 'DXB' }, dwc: { city: 'Dubai', code: 'DWC' },
  doha: { city: 'Doha', code: 'DOH' }, london: { city: 'London', code: 'LHR' }, singapore: { city: 'Singapore', code: 'SIN' }
};

function extractRequest(text) {
  const routeMatch = text.match(/\bfrom\s+([a-z ]{3,24}?)\s+to\s+([a-z ]{3,24}?)(?=\s+(?:for|on|at|with|and|date|depart)|[,.!?]|$)/i)
    || text.match(/\b(new delhi|delhi|del|mumbai|bombay|bom|bengaluru|bangalore|blr|dubai|dxb|dwc|doha|london|singapore)\s+to\s+(new delhi|delhi|del|mumbai|bombay|bom|bengaluru|bangalore|blr|dubai|dxb|dwc|doha|london|singapore)\b/i);
  const origin = routeMatch ? AIRPORTS[routeMatch[1].trim().toLowerCase()] : null;
  const destination = routeMatch ? AIRPORTS[routeMatch[2].trim().toLowerCase()] : null;
  const passengerMatch = text.match(/\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:passengers?|pax|travellers?|travelers?|people)\b/i);
  const dateMatch = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  let timeMatch = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  let departureTime = timeMatch ? `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}` : null;
  if (!departureTime) {
    timeMatch = text.match(/\b(1[0-2]|0?[1-9])\s*(am|pm)\b/i);
    if (timeMatch) {
      let hour = Number(timeMatch[1]) % 12;
      if (timeMatch[2].toLowerCase() === 'pm') hour += 12;
      departureTime = `${String(hour).padStart(2, '0')}:00`;
    }
  }
  return {
    origin, destination,
    passengers: passengerMatch ? ({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }[passengerMatch[1].toLowerCase()] || Number(passengerMatch[1])) : null,
    departureDate: dateMatch?.[1] || null,
    departureTime
  };
}

function isDemoRequest(message, history = []) {
  const current = String(message || '');
  const priorUsers = history.filter(turn => turn.role === 'user').map(turn => turn.content || '');
  const contextText = [...priorUsers.slice(-4), current].join(' ');
  const request = extractRequest(contextText);
  const charter = /\b(charter\s+(?:quote|quotation)|prepare\s+(?:a\s+)?charter|quote\s+(?:a\s+)?charter)\b/i.test(contextText);
  const aircraft = /\b(private\s+aircraft|private\s+jet|aircraft\s+from|jet\s+from)\b/i.test(contextText);
  if (!request.origin || !request.destination || !request.passengers) return null;
  if (charter) return { kind: 'charter_quote', request, contextText };
  if (aircraft) return { kind: 'aircraft_recommendation', request, contextText };
  return null;
}

function summarize(step) {
  if (step.status !== 'completed') return step.error || step.status;
  if (step.tool === 'search_jets') return `${step.result?.count || 0} matching fleet record(s)`;
  if (step.tool === 'recommend_aircraft') return `${step.result?.recommendations?.length || 0} aircraft ranked`;
  if (step.tool === 'get_charter_pricing_basis') return `Stored hourly rates read; total quote basis ${step.result?.status || 'unavailable'}`;
  if (step.tool === 'check_jet_request_conflicts') return `${step.result?.knownRequestConflicts ?? 'unknown'} known request conflict(s); not a live availability check`;
  if (step.agent === 'verification_agent') return `Verification ${step.result?.status || 'unavailable'}`;
  return 'Completed';
}

function statusForStep(step) {
  return {
    id: step.id, agent: step.agent, tool: step.tool, status: step.status,
    startedAt: step.startedAt, finishedAt: step.finishedAt,
    durationMs: step.startedAt && step.finishedAt ? Math.max(0, new Date(step.finishedAt) - new Date(step.startedAt)) : undefined,
    resultSummary: summarize(step), error: step.error || undefined
  };
}

function makePlan(kind, request) {
  const plan = [
    { id: 'fleet_discovery', agent: 'aircraft_advisor', tool: 'search_jets', args: { passengers: request.passengers }, dependsOn: [] },
    { id: 'aircraft_recommendation', agent: 'aircraft_advisor', tool: 'recommend_aircraft', args: { passengers: request.passengers, originAirport: request.origin.code, destinationAirport: request.destination.code }, dependsOn: ['fleet_discovery'] }
  ];
  if (kind === 'charter_quote') {
    plan.push({ id: 'pricing_intelligence', agent: 'pricing_agent', tool: 'get_charter_pricing_basis', args: { passengers: request.passengers, originAirport: request.origin.code, destinationAirport: request.destination.code }, dependsOn: ['aircraft_recommendation'] });
  }
  if (request.departureDate) {
    plan.push({ id: 'known_request_conflicts', agent: 'aircraft_advisor', tool: 'check_jet_request_conflicts', args: deps => ({ jetId: deps.aircraft_recommendation.recommendations?.[0]?.id, date: request.departureDate }), dependsOn: ['aircraft_recommendation'] });
  }
  plan.push({ id: 'independent_verification', agent: 'verification_agent', tool: 'verify_aircraft_evidence', args: {}, dependsOn: plan.map(step => step.id) });
  return plan;
}

function deterministicReply(kind, request, recommendation, pricing, verification, knownRequestConflicts) {
  const route = `${request.origin.city} (${request.origin.code}) to ${request.destination.city} (${request.destination.code})`;
  const selected = verification.verifiedAircraft.slice(0, 3);
  if (verification.status === 'rejected') return `I could not verify the fleet results for ${route}. I have not prepared a recommendation or charter request.`;
  if (kind === 'aircraft_recommendation') {
    if (!selected.length) return `No matching aircraft records were returned for ${request.passengers} passengers on ${route}. This is a fleet search result, not a statement about aircraft available elsewhere.`;
    const options = selected.map(jet => `• ${jet.name} — ${jet.capacity} seats, listed range ${jet.rangeNm.toLocaleString()} nm, listed hourly rate $${Number(jet.listedHourlyRateUsd).toLocaleString()}; heuristic fit ${jet.heuristicFitScore}/100.`).join('\n');
    return `I checked the SkyLuxe fleet for ${request.passengers} passengers, ${route}.\n\n${options}\n\nThese aircraft details were verified against current fleet records. Fit scores are deterministic heuristics, not probabilities. Operational availability and a confirmed charter price are not verified.`;
  }
  const rateLines = (pricing?.listedHourlyRates || []).slice(0, 3).map(row => `• ${row.name} — stored rate $${Number(row.listedHourlyRateUsd).toLocaleString()} per hour, ${row.capacity} seats.`).join('\n');
  const pricingLine = rateLines ? `\n\nStored hourly-rate context:\n${rateLines}` : '\n\nNo suitable stored hourly-rate records were returned.';
  const requestLine = Number(knownRequestConflicts?.knownRequestConflicts) > 0
    ? '\n\nA pending or confirmed request conflict is recorded for the selected date. Operations review is required; no approval request was prepared.'
    : request.departureDate && request.departureTime
    ? '\n\nA charter request proposal is being prepared for your approval. It is not a booking or an operator-confirmed quote.'
    : '\n\nTo prepare a dated request for approval, please provide the departure date and preferred departure time. I can show stored hourly rates, but cannot calculate a total quote because verified flight duration, repositioning, fees, taxes, and an operator quote are unavailable.';
  return `I checked actual SkyLuxe fleet and pricing records for ${request.passengers} passengers, ${route}.${pricingLine}${requestLine}\n\nAircraft fit is a heuristic; fleet records do not confirm operational availability. The displayed hourly rate is stored list data, not a total charter price.`;
}

function verifyGeneratedText(answer, kind, request, verification, recommendation = null, pricing = null) {
  if (typeof answer !== 'string' || !answer.trim() || answer.length > 4000 || /<[^>]+>/.test(answer)) return false;
  const normalized = answer.toLowerCase();
  const supportedNames = verification.verifiedAircraft.map(jet => jet.name.toLowerCase());
  if (supportedNames.length && !supportedNames.some(name => normalized.includes(name))) return false;
  const caveatsRemoved = answer
    .replace(/(?:operational\s+)?availability\s+(?:is\s+)?unverified/gi, '')
    .replace(/not\s+(?:a\s+)?confirmed\s+(?:availability|price|quote|booking)/gi, '')
    .replace(/not\s+(?:verified|confirmed)\s+(?:availability|price|quote|booking)/gi, '')
    .replace(/cannot\s+confirm\s+(?:availability|price|quote|booking)/gi, '')
    .replace(/not\s+(?:operational\s+)?available/gi, '')
    .replace(/not\s+(?:a\s+)?booking/gi, '')
    .replace(/not\s+guaranteed/gi, '')
    .replace(/unverified\s+(?:availability|price|quote|booking)/gi, '');
  if (/\b(?:available|availability|confirmed|booked|guaranteed)\b/i.test(caveatsRemoved)
    || !/\b(unverified|not confirmed|not verified|cannot confirm|not a confirmed)\b/i.test(answer)) return false;
  if (kind === 'charter_quote' && !/\b(total quote|total price|operator quote)\b/i.test(answer)) return false;

  const evidence = JSON.stringify({
    passengers: request.passengers,
    route: request.origin.code + ' ' + request.destination.code,
    aircraft: verification.verifiedAircraft,
    recommendation,
    pricing
  });
  const allowedNumbers = new Set((evidence.match(/\d[\d,]*(?:\.\d+)?/g) || []).map(value => value.replaceAll(',', '')));
  const answerNumbers = answer.match(/\d[\d,]*(?:\.\d+)?/g) || [];
  return answerNumbers.every(value => allowedNumbers.has(value.replaceAll(',', '')));
}

async function synthesize({ kind, message, request, recommendation, pricing, knownRequestConflicts, verification }) {
  if (verification.status === 'rejected') return { reply: deterministicReply(kind, request, recommendation, pricing, verification, knownRequestConflicts), providerGenerated: false, responseStatus: 'deterministic' };
  try {
    const response = await llm.chat({
      temperature: 0.1,
      messages: [
        { role: 'system', content: 'Write a concise SkyLuxe response using only the supplied verified database evidence. Do not claim booking, operational availability, a confirmed quote, or facts absent from the evidence. State that fleet availability is unverified. For charter pricing, state that there is no verified total quote. Return only the response text.' },
        { role: 'user', content: JSON.stringify({ request: message, kind, passengers: request.passengers, route: `${request.origin.city} (${request.origin.code}) to ${request.destination.city} (${request.destination.code})`, verifiedAircraft: verification.verifiedAircraft, pricingBasis: pricing || null, knownRequestConflicts: knownRequestConflicts || null }) }
      ]
    });
    if (verifyGeneratedText(response.content, kind, request, verification, recommendation, pricing)) {
      return { reply: response.content.trim(), providerGenerated: true, responseStatus: 'verified' };
    }
    return { reply: deterministicReply(kind, request, recommendation, pricing, verification, knownRequestConflicts), providerGenerated: false, responseStatus: 'rejected_provider_fallback' };
  } catch {
    return { reply: deterministicReply(kind, request, recommendation, pricing, verification, knownRequestConflicts), providerGenerated: false, responseStatus: 'deterministic' };
  }
}

async function runDemoWorkflow({ message, history = [], ctx, definitions, registry, onCheckpoint = async () => {}, onWorkflowEvent = async () => {} }) {
  const classification = isDemoRequest(message, history);
  if (!classification) return null;
  const { kind, request } = classification;
  const plan = makePlan(kind, request);
  let selectedAgents = [...new Set(plan.map(step => step.agent))];
  await onWorkflowEvent({ type: 'plan', intent: kind, selectedAgents, executionSteps: plan.map(step => ({ id: step.id, agent: step.agent, tool: step.tool, status: 'queued' })) });

  const plannedTools = registeredToolDispatcher({
    definitions, registry, ctx,
    onTool: event => onCheckpoint({ ...event, step: plan.findIndex(item => item.id === event.step) + 1 })
  });
  const stepStates = new Map(plan.map(step => [step.id, { ...step, status: 'queued' }]));
  const result = await executePlan({
    steps: plan,
    signal: ctx.signal,
    dispatch: async (step, dependencies) => {
      if (step.agent !== 'verification_agent') return plannedTools(step, dependencies);
      const verification = await verifyAircraftWorkflow({
        discovery: dependencies.fleet_discovery,
        recommendation: dependencies.aircraft_recommendation,
        pricing: dependencies.pricing_intelligence,
        knownRequestConflicts: dependencies.known_request_conflicts,
        originAirport: request.origin.code,
        destinationAirport: request.destination.code,
        passengers: request.passengers
      });
      return verification;
    },
    onStep: async step => {
      stepStates.set(step.id, step);
      // `executePlan` keeps raw tool results in memory; only concise progress
      // summaries are persisted or exposed to the administrator dashboard.
      await onWorkflowEvent({
        type: 'steps', intent: kind, selectedAgents,
        executionSteps: plan.map(item => statusForStep(stepStates.get(item.id)))
      });
    }
  });

  const sanitizedSteps = result.steps.map(statusForStep);
  await onWorkflowEvent({ type: 'steps', intent: kind, selectedAgents, executionSteps: sanitizedSteps });
  const byId = Object.fromEntries(result.steps.map(step => [step.id, step.result]));
  const verification = byId.independent_verification || { status: 'rejected', findings: ['Verification did not complete.'] };
  await onWorkflowEvent({ type: 'verification', verification });
  const knownRequestConflicts = byId.known_request_conflicts;
  const generated = await synthesize({ kind, message: classification.contextText, request, recommendation: byId.aircraft_recommendation, pricing: byId.pricing_intelligence, knownRequestConflicts, verification });
  verification.responseStatus = generated.responseStatus;
  const reply = generated.reply;
  await onWorkflowEvent({ type: 'final', finalResponse: reply, providerGenerated: generated.providerGenerated });

  const proposals = [];
  const executionSteps = [...sanitizedSteps];
  let finalReply = reply;
  let interaction = null;
  if (kind === 'charter_quote' && verification.status !== 'rejected') {
    if (Number(knownRequestConflicts?.knownRequestConflicts) > 0) {
      finalReply += '\n\nA pending or confirmed request conflict is recorded for this date, so I did not prepare an approval request. Operations review is required.';
    } else if (request.departureDate && request.departureTime && verification.verifiedAircraft.length) {
      const jet = verification.verifiedAircraft[0];
      const proposalTool = 'propose_charter_request';
      selectedAgents = [...new Set([...selectedAgents, 'concierge'])];
      const allowed = registry.resolve(definitions.concierge.tools, ctx.role);
      const proposal = await registry.execute(proposalTool, {
        jetId: jet.id,
        passengers: request.passengers,
        departure: { city: request.origin.city, airport: request.origin.code, date: request.departureDate, time: request.departureTime },
        arrival: { city: request.destination.city, airport: request.destination.code }
      }, ctx, allowed);
      await onCheckpoint({ type: 'tool_finished', step: plan.length + 1, tool: proposalTool, ok: proposal.ok, durationMs: 0 });
      if (proposal.ok && proposal.proposal) {
        proposals.push(proposal.proposal);
        executionSteps.push({ id: 'approval_proposal', agent: 'concierge', tool: proposalTool, status: 'waiting_approval', resultSummary: 'Charter request prepared for member approval; not submitted.' });
        await onWorkflowEvent({ type: 'approval_prepared', selectedAgents, executionSteps });
      } else {
        executionSteps.push({ id: 'approval_proposal', agent: 'concierge', tool: proposalTool, status: 'failed', error: 'proposal_validation_failed', resultSummary: 'Could not prepare an approval proposal from the current request.' });
        finalReply += '\n\nThe charter request could not be prepared. Please review the departure date, time, and selected aircraft before trying again.';
      }
    } else {
      interaction = {
        question: 'What departure date and preferred departure time should I use before preparing the charter request for approval?',
        options: ['I will send a specific date and time', 'I am flexible; I will share a date window']
      };
    }
  }

  await onWorkflowEvent({ type: 'final', finalResponse: finalReply, providerGenerated: generated.providerGenerated });
  return {
    agent: kind === 'aircraft_recommendation' ? 'aircraft_advisor' : 'concierge',
    reply: finalReply,
    proposals,
    interaction,
    trace: result.steps.filter(step => step.tool !== 'verify_aircraft_evidence').map(step => ({ step: plan.findIndex(item => item.id === step.id) + 1, tool: step.tool, ok: step.status === 'completed', ms: statusForStep(step).durationMs || 0 })),
    steps: plan.length,
    selectedAgents,
    executionSteps,
    verification,
    providerGenerated: generated.providerGenerated,
    intent: kind
  };
}

module.exports = { extractRequest, isDemoRequest, makePlan, verifyGeneratedText, runDemoWorkflow };
