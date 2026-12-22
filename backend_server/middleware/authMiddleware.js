const jwt = require('jsonwebtoken');

function extractBearerToken(req) {
  const authorization = req.get('authorization') || '';
  const parts = authorization.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0] !== 'Bearer' || !parts[1]) {
    return null;
  }
  return parts[1];
}

function verifyBearerToken(token) {
  const payload = jwt.verify(token, process.env.JWT_SECRET);
  if (!payload || !payload.sub) {
    throw new jwt.JsonWebTokenError('Missing subject');
  }
  return { userId: payload.sub, email: payload.email };
}

function requireAuth(req, res, next) {
  const token = extractBearerToken(req);
  if (!token) {
    return res.status(401).json({ message: 'Bearer token is required' });
  }

  try {
    req.auth = verifyBearerToken(token);
    return next();
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }
    return next(error);
  }
}

/**
 * Attaches req.auth when a valid Bearer token is present without rejecting guests.
 */
function optionalAuth(req, res, next) {
  const token = extractBearerToken(req);
  if (!token) {
    req.auth = null;
    return next();
  }

  try {
    req.auth = verifyBearerToken(token);
  } catch (error) {
    if (!(error instanceof jwt.JsonWebTokenError)) {
      return next(error);
    }
    req.auth = null;
  }
  return next();
}

module.exports = requireAuth;
module.exports.requireAuth = requireAuth;
module.exports.optionalAuth = optionalAuth;
