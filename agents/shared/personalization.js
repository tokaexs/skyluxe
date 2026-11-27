/**
 * Personalization (shared service, not an agent).
 * Step 1: a safe profile snapshot injected into agent prompts.
 * Later: segment (CustomerSegment), loyalty (LoyaltyInsight), recent
 * AnalyticsEvent history, etc. are added here and every agent benefits.
 *
 * Only whitelisted fields leave this file: no email, phone, wallet, tokens.
 */
const User = require('../../models/User');

async function getContext(userId) {
  const u = await User.findById(userId)
    .select('firstName membership points passportStats preferences')
    .lean();
  if (!u) return null;

  return {
    firstName: u.firstName,
    membership: u.membership || 'none',
    points: u.points || 0,
    privateJetHours: u.passportStats?.privateJetHours || 0,
    flightsTaken: u.passportStats?.flightsTaken || 0,
    favoriteDestinations: (u.passportStats?.favoriteDestinations || []).slice(0, 5),
    preferences: u.preferences || {}
  };
}

module.exports = { getContext };
