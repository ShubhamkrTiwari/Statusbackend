const jwt = require('jsonwebtoken');

function requireAuth(req, res, next) {
  const authorization = req.get('authorization') || '';
  const parts = authorization.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0] !== 'Bearer' || !parts[1]) {
    return res.status(401).json({ message: 'Bearer token is required' });
  }

  try {
    const payload = jwt.verify(parts[1], process.env.JWT_SECRET);
    if (!payload || !payload.sub) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }
    req.auth = { userId: payload.sub, email: payload.email };
    return next();
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }
    return next(error);
  }
}

module.exports = requireAuth;
