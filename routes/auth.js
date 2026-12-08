const r = require('express').Router();
const User = require('../models/User'), Category = require('../models/Category');
const { protect, allow, sign } = require('../middleware/auth');
const { upload, saveFile } = require('../middleware/upload');
const { wrap, need, ApiError } = require('../utils/helpers');
const notify = require('../services/notify');
const { emitAll } = require('../socket');

const strong = p => typeof p === 'string' && p.length >= 6;

r.post('/register', wrap(async (req, res) => {
  const { name, email, password, role = 'customer', phone, inviteCode, category } = req.body;
  need({ name, email, password });
  if (!strong(password)) throw new ApiError(400, 'Password must be at least 6 characters');
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new ApiError(400, 'Invalid email address');
  if (!['customer', 'provider', 'admin'].includes(role)) throw new ApiError(400, 'Invalid role');
  if (role === 'admin' && (!process.env.ADMIN_INVITE_CODE || inviteCode !== process.env.ADMIN_INVITE_CODE)) throw new ApiError(403, 'Invalid admin invite code');
  if (role === 'provider') { need({ category }); if (!(await Category.findById(category))) throw new ApiError(400, 'Invalid category'); }
  if (await User.findOne({ email })) throw new ApiError(409, 'An account with this email already exists');
  // AUTO_VERIFY_PROVIDERS=true (default) lets new providers appear to customers immediately (good for demos).
  // Set it to "false" in .env to require admin verification first.
  const auto = role === 'provider' && process.env.AUTO_VERIFY_PROVIDERS !== 'false';
  const user = await User.create({ name, email, password, role, phone, ...(role === 'provider' && { category, ...(auto && { verification: 'verified' }) }) });
  if (role === 'provider') emitAll('catalog:update', {});
  res.status(201).json({ token: sign(user), user: await User.findById(user._id) });
}));

r.post('/login', wrap(async (req, res) => {
  const { email, password } = req.body; need({ email, password });
  const user = await User.findOne({ email: String(email).toLowerCase() }).select('+password');
  if (!user || !(await user.matches(password))) throw new ApiError(401, 'Invalid email or password');
  if (user.blocked) throw new ApiError(403, 'Your account has been blocked. Please contact support.');
  res.json({ token: sign(user), user: await User.findById(user._id) });
}));

r.get('/me', protect, wrap(async (req, res) => res.json(await User.findById(req.user._id).populate('category', 'name icon'))));

r.put('/me', protect, wrap(async (req, res) => {
  const f = {}; ['name', 'phone', 'address', 'city', 'bio'].forEach(k => { if (req.body[k] !== undefined) f[k] = req.body[k]; });
  if (f.name === '') throw new ApiError(400, 'Name cannot be empty');
  res.json(await User.findByIdAndUpdate(req.user._id, f, { new: true, runValidators: true }).populate('category', 'name icon'));
}));

r.put('/me/password', protect, wrap(async (req, res) => {
  const { currentPassword, newPassword } = req.body; need({ currentPassword, newPassword });
  if (!strong(newPassword)) throw new ApiError(400, 'New password must be at least 6 characters');
  const u = await User.findById(req.user._id).select('+password');
  if (!(await u.matches(currentPassword))) throw new ApiError(400, 'Current password is incorrect');
  u.password = newPassword; await u.save(); res.json({ message: 'Password updated' });
}));

r.post('/me/avatar', protect, upload.single('file'), wrap(async (req, res) => {
  if (!req.file) throw new ApiError(400, 'Choose an image first');
  const url = await saveFile(req.file, 'sahulat/avatars');
  res.json(await User.findByIdAndUpdate(req.user._id, { avatar: url }, { new: true }));
}));

// Provider verification documents (CNIC, certificates, ...). Sends the profile to admin review.
r.post('/me/documents', protect, allow('provider'), upload.single('file'), wrap(async (req, res) => {
  if (!req.file) throw new ApiError(400, 'Choose a file first');
  const url = await saveFile(req.file, 'sahulat/documents');
  const u = await User.findByIdAndUpdate(req.user._id, { $push: { documents: { name: req.body.name || req.file.originalname, url } }, ...(req.user.verification !== 'verified' && { verification: 'pending' }) }, { new: true });
  const admins = await User.find({ role: 'admin' }).select('_id');
  await Promise.all(admins.map(a => notify(a._id, 'Provider documents uploaded', `${u.name} submitted documents for verification`, { type: 'verification', link: '/admin/users' })));
  res.json(u);
}));
r.delete('/me/documents/:docId', protect, allow('provider'), wrap(async (req, res) => {
  res.json(await User.findByIdAndUpdate(req.user._id, { $pull: { documents: { _id: req.params.docId } } }, { new: true }));
}));
module.exports = r;
