const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { ApiError, wrap } = require('../utils/helpers');
exports.protect = wrap(async (req, res, next) => {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!t) throw new ApiError(401, 'Not authenticated');
  let p; try { p = jwt.verify(t, process.env.JWT_SECRET); } catch { throw new ApiError(401, 'Invalid or expired token'); }
  const u = await User.findById(p.id);
  if (!u) throw new ApiError(401, 'User no longer exists');
  if (u.blocked) throw new ApiError(403, 'Your account has been blocked. Please contact support.');
  req.user = u; next();
});
// RBAC: allow('admin'), allow('customer','provider') ...
exports.allow = (...roles) => (req, res, next) => roles.includes(req.user.role) ? next() : next(new ApiError(403, 'You do not have permission for this action'));
exports.sign = u => jwt.sign({ id: u.id, role: u.role }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES || '7d' });
