const r = require('express').Router();
const Service = require('../models/Service'), Booking = require('../models/Booking'), Transaction = require('../models/Transaction'), User = require('../models/User'), Category = require('../models/Category');
const { protect, allow } = require('../middleware/auth');
const { wrap, need, ApiError } = require('../utils/helpers');
const { emitAll } = require('../socket');
r.use(protect, allow('provider'));

r.get('/services', wrap(async (req, res) => res.json(await Service.find({ provider: req.user._id }).sort('-createdAt').populate('category', 'name icon'))));
const clean = b => { const o = {}; ['category', 'title', 'description', 'price', 'durationMins', 'active'].forEach(k => b[k] !== undefined && (o[k] = b[k])); return o; };
r.post('/services', wrap(async (req, res) => {
  need({ title: req.body.title, price: req.body.price, category: req.body.category });
  if (!(await Category.findById(req.body.category))) throw new ApiError(400, 'Invalid category');
  const created = await Service.create({ ...clean(req.body), provider: req.user._id }); emitAll('catalog:update', {});
  res.status(201).json(created);
}));
r.put('/services/:id', wrap(async (req, res) => {
  const s = await Service.findOneAndUpdate({ _id: req.params.id, provider: req.user._id }, clean(req.body), { new: true, runValidators: true });
  if (!s) throw new ApiError(404, 'Service not found'); emitAll('catalog:update', {}); res.json(s);
}));
r.delete('/services/:id', wrap(async (req, res) => {
  if (await Booking.exists({ service: req.params.id, status: { $in: ['pending', 'accepted', 'in_progress'] } })) throw new ApiError(400, 'This service has active bookings. Deactivate it instead.');
  const s = await Service.findOneAndDelete({ _id: req.params.id, provider: req.user._id }); if (!s) throw new ApiError(404, 'Service not found'); emitAll('catalog:update', {}); res.json({ ok: true });
}));

r.get('/stats', wrap(async (req, res) => {
  const id = req.user._id, since = new Date(Date.now() - 13 * 864e5); since.setHours(0, 0, 0, 0);
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const sum = async m => (await Transaction.aggregate([{ $match: { user: id, type: 'earning', ...m } }, { $group: { _id: null, t: { $sum: '$amount' } } }]))[0]?.t || 0;
  const [total, month, daily, byStatus] = await Promise.all([
    sum({}), sum({ createdAt: { $gte: monthStart } }),
    Transaction.aggregate([{ $match: { user: id, type: 'earning', createdAt: { $gte: since } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, total: { $sum: '$amount' } } }]),
    Booking.aggregate([{ $match: { provider: id } }, { $group: { _id: '$status', n: { $sum: 1 } } }])
  ]);
  const map = Object.fromEntries(daily.map(d => [d._id, d.total]));
  const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(since.getTime() + i * 864e5).toISOString().slice(0, 10); return { date: d, total: map[d] || 0 }; });
  res.json({ total, month, days, counts: Object.fromEntries(byStatus.map(s => [s._id, s.n])), rating: req.user.rating, ratingCount: req.user.ratingCount, verification: req.user.verification, wallet: req.user.wallet });
}));

r.put('/availability', wrap(async (req, res) => {
  const { days, slots } = req.body;
  if (!Array.isArray(days) || !Array.isArray(slots) || !days.every(d => d >= 0 && d <= 6) || !slots.every(s => /^\d{2}:\d{2}$/.test(s))) throw new ApiError(400, 'Invalid availability');
  const u = await User.findByIdAndUpdate(req.user._id, { availability: { days, slots } }, { new: true }); emitAll('catalog:update', {}); res.json(u);
}));
// upcoming active bookings for the availability calendar
r.get('/calendar', wrap(async (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  res.json(await Booking.find({ provider: req.user._id, date: { $gte: today }, slotLock: true }).select('date slot status serviceTitle bookingId').sort('date slot'));
}));
module.exports = r;
