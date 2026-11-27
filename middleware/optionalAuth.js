const jwt = require('jsonwebtoken');
const User = require('../models/User');

// Attach a verified user when credentials are present without making a public
// endpoint require login. Never decode an unverified token for event attribution.
const optionalAuth = async (req, _res, next) => {
  try {
    const token = req.header('Authorization')?.replace(/^Bearer\s+/i, '');
    if (token) {
      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key');
      const id = decoded.userId || decoded.id || decoded._id || decoded.sub;
      if (id) req.user = await User.findById(id).select('-password');
    } else if (req.isAuthenticated?.() && req.user) {
      if (!req.user.email) req.user = await User.findById(req.user._id || req.user.id).select('-password');
    }
  } catch (_error) {
    // Invalid optional credentials are ignored; the public request can continue.
  }
  next();
};

module.exports = optionalAuth;
