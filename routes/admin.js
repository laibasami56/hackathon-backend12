const r = require('express').Router();
const User = require('../models/User'), Category = require('../models/Category'), Service = require('../models/Service'), Booking = require('../models/Booking'), Transaction = require('../models/Transaction'), Review = require('../models/Review'), Complaint = require('../models/Complaint'), Setting = require('../models/Setting'), Notification = require('../models/Notification');
const { protect, allow } = require('../middleware/auth');
const { wrap, need, ApiError, esc, sendExport } = require('../utils/helpers');
const { transition, refundCompleted, moveWallet } = require('../services/bookingService');
const { recalc } = require('./reviews');
const notify = require('../services/notify');
const { emitAll, emitUser } = require('../socket');
r.use(protect, allow('admin'));
const rx = s => new RegExp(esc(s), 'i');
const dateRange = (q, f) => { if (q.from || q.to) f.createdAt = { ...(q.from && { $gte: new Date(q.from) }), ...(q.to && { $lte: new Date(q.to + 'T23:59:59') }) }; };

// ---------- analytics ----------
r.get('/stats', wrap(async (req, res) => {
  const since = new Date(Date.now() - 13 * 864e5); since.setHours(0, 0, 0, 0);
  const tsum = async type => (await Transaction.aggregate([{ $match: { type } }, { $group: { _id: null, t: { $sum: '$amount' } } }]))[0]?.t || 0;
  const [roles, statuses, rev, gmv, topups, refunds, daily, top, openComplaints, pendingVerif] = await Promise.all([
    User.aggregate([{ $group: { _id: '$role', n: { $sum: 1 } } }]),
    Booking.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    Booking.aggregate([{ $group: { _id: null, t: { $sum: '$commission' } } }]),
    Booking.aggregate([{ $match: { status: 'completed' } }, { $group: { _id: null, t: { $sum: '$price' } } }]),
    tsum('topup'), tsum('refund'),
    Booking.aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, bookings: { $sum: 1 }, revenue: { $sum: '$commission' } } }]),
    Booking.aggregate([{ $match: { status: 'completed' } }, { $group: { _id: '$provider', jobs: { $sum: 1 }, value: { $sum: '$price' } } }, { $sort: { value: -1 } }, { $limit: 5 }, { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'p' } }, { $project: { jobs: 1, value: 1, name: { $arrayElemAt: ['$p.name', 0] } } }]),
    Complaint.countDocuments({ status: { $ne: 'resolved' } }),
    User.countDocuments({ role: 'provider', verification: 'pending' })
  ]);
  const m = Object.fromEntries(daily.map(d => [d._id, d]));
  const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(since.getTime() + i * 864e5).toISOString().slice(0, 10); return { date: d, bookings: m[d]?.bookings || 0, revenue: m[d]?.revenue || 0 }; });
  res.json({ roles: Object.fromEntries(roles.map(x => [x._id, x.n])), statuses: Object.fromEntries(statuses.map(x => [x._id, x.n])), revenue: rev[0]?.t || 0, gmv: gmv[0]?.t || 0, topups, refunds, days, top, openComplaints, pendingVerif });
}));

// ---------- users ----------
const userFilter = q => { const f = {}; if (q.role) f.role = q.role; if (q.verification) f.verification = q.verification; if (q.blocked) f.blocked = q.blocked === 'true'; if (q.search) f.$or = [{ name: rx(q.search) }, { email: rx(q.search) }, { phone: rx(q.search) }]; return f; };
r.get('/users', wrap(async (req, res) => res.json(await User.find(userFilter(req.query)).sort('-createdAt').limit(300).populate('category', 'name'))));
r.patch('/users/:id', wrap(async (req, res) => {
  const u = await User.findById(req.params.id); if (!u) throw new ApiError(404, 'User not found');
  if (u.role === 'admin' && String(u._id) !== String(req.user._id) && req.body.blocked) throw new ApiError(400, 'Cannot block another admin');
  if (String(u._id) === String(req.user._id) && req.body.blocked) throw new ApiError(400, 'You cannot block yourself');
  if (req.body.blocked !== undefined) u.blocked = !!req.body.blocked;
  if (req.body.verification) {
    if (u.role !== 'provider' || !['verified', 'rejected', 'pending', 'unverified'].includes(req.body.verification)) throw new ApiError(400, 'Invalid verification change');
    u.verification = req.body.verification;
    await notify(u._id, `Verification ${u.verification}`, u.verification === 'verified' ? 'Congratulations! You are now a verified SAHULAT provider.' : `Your verification status is now ${u.verification}. Please check your documents.`, { type: 'verification', link: '/profile' });
  }
  await u.save(); emitAll('catalog:update', {}); emitUser(u._id, 'profile:update', {}); res.json(u);
}));
r.post('/users/:id/wallet', wrap(async (req, res) => {
  const amount = Number(req.body.amount); need({ amount: req.body.amount });
  if (!Number.isFinite(amount) || amount === 0) throw new ApiError(400, 'Enter a non-zero amount (negative to deduct)');
  const tx = await moveWallet(req.params.id, amount, { type: 'adjustment', note: `Admin adjustment (simulated): ${req.body.note || 'no note'}` });
  await notify(req.params.id, 'Wallet adjusted', `An admin ${amount > 0 ? 'added' : 'deducted'} PKR ${Math.abs(amount)}`, { type: 'wallet' });
  res.json(tx);
}));
r.delete('/users/:id', wrap(async (req, res) => {
  const u = await User.findById(req.params.id); if (!u) throw new ApiError(404, 'User not found');
  if (u.role === 'admin') throw new ApiError(400, 'Admins cannot be deleted');
  if (await Booking.exists({ $or: [{ customer: u._id }, { provider: u._id }], status: { $in: ['pending', 'accepted', 'in_progress'] } })) throw new ApiError(400, 'User has active bookings. Block the user instead.');
  await Service.deleteMany({ provider: u._id }); await u.deleteOne(); res.json({ ok: true });
}));

// ---------- categories & services ----------
r.get('/categories', wrap(async (req, res) => res.json(await Category.find().sort('name'))));
r.post('/categories', wrap(async (req, res) => { need({ name: req.body.name }); res.status(201).json(await Category.create({ name: req.body.name, icon: req.body.icon || '🛠️' })); }));
r.put('/categories/:id', wrap(async (req, res) => res.json(await Category.findByIdAndUpdate(req.params.id, { name: req.body.name, icon: req.body.icon, active: req.body.active }, { new: true, runValidators: true, omitUndefined: true }))));
r.delete('/categories/:id', wrap(async (req, res) => {
  if (await Service.exists({ category: req.params.id })) throw new ApiError(400, 'Category has services. Deactivate it instead.');
  await Category.findByIdAndDelete(req.params.id); res.json({ ok: true });
}));
r.get('/services', wrap(async (req, res) => {
  const f = {}; if (req.query.category) f.category = req.query.category; if (req.query.active) f.active = req.query.active === 'true'; if (req.query.search) f.title = rx(req.query.search);
  res.json(await Service.find(f).sort('-createdAt').limit(300).populate('provider', 'name verification').populate('category', 'name icon'));
}));
r.patch('/services/:id', wrap(async (req, res) => { const s = await Service.findByIdAndUpdate(req.params.id, { active: !!req.body.active }, { new: true }); emitAll('catalog:update', {}); res.json(s); }));
r.delete('/services/:id', wrap(async (req, res) => {
  if (await Booking.exists({ service: req.params.id, status: { $in: ['pending', 'accepted', 'in_progress'] } })) throw new ApiError(400, 'Service has active bookings');
  await Service.findByIdAndDelete(req.params.id); res.json({ ok: true });
}));

// ---------- bookings ----------
const bookingFilter = async q => {
  const f = {}; if (q.status) f.status = q.status; dateRange(q, f);
  if (q.search) { const users = await User.find({ name: rx(q.search) }).select('_id'); f.$or = [{ bookingId: rx(q.search) }, { serviceTitle: rx(q.search) }, { customer: { $in: users } }, { provider: { $in: users } }]; }
  return f;
};
r.get('/bookings', wrap(async (req, res) => res.json(await Booking.find(await bookingFilter(req.query)).sort('-createdAt').limit(300).populate('customer', 'name').populate('provider', 'name'))));
r.patch('/bookings/:id/status', wrap(async (req, res) => {
  const b = await Booking.findById(req.params.id); if (!b) throw new ApiError(404, 'Booking not found'); need({ status: req.body.status });
  res.json(await transition(b, req.body.status, { user: req.user, note: req.body.note || 'Changed by admin' }));
}));
r.post('/bookings/:id/refund', wrap(async (req, res) => {
  const b = await Booking.findById(req.params.id); if (!b) throw new ApiError(404, 'Booking not found');
  if (b.paymentStatus !== 'paid') throw new ApiError(400, 'Booking is already refunded');
  res.json(b.status === 'completed' ? await refundCompleted(b, req.user, req.body.note) : await transition(b, 'cancelled', { user: req.user, note: req.body.note || 'Cancelled and refunded by admin' }));
}));

// ---------- payments / reviews / complaints ----------
const txFilter = async q => { const f = {}; if (q.type) f.type = q.type; dateRange(q, f); if (q.search) { const us = await User.find({ name: rx(q.search) }).select('_id'); f.$or = [{ ref: rx(q.search) }, { user: { $in: us } }]; } return f; };
r.get('/transactions', wrap(async (req, res) => res.json(await Transaction.find(await txFilter(req.query)).sort('-createdAt').limit(300).populate('user', 'name role').populate('booking', 'bookingId'))));
r.get('/reviews', wrap(async (req, res) => res.json(await Review.find().sort('-createdAt').limit(200).populate('customer', 'name').populate('provider', 'name').populate('service', 'title'))));
r.delete('/reviews/:id', wrap(async (req, res) => { const rv = await Review.findByIdAndDelete(req.params.id); if (!rv) throw new ApiError(404, 'Review not found'); await recalc(rv.provider, rv.service); res.json({ ok: true }); }));
r.get('/complaints', wrap(async (req, res) => { const f = req.query.status ? { status: req.query.status } : {}; res.json(await Complaint.find(f).sort('-createdAt').populate('user', 'name role email').populate('booking', 'bookingId')); }));
r.patch('/complaints/:id', wrap(async (req, res) => {
  const c = await Complaint.findByIdAndUpdate(req.params.id, { status: req.body.status, reply: req.body.reply }, { new: true, omitUndefined: true }); if (!c) throw new ApiError(404, 'Ticket not found');
  await notify(c.user, 'Support ticket updated', `"${c.subject}" is now ${c.status.replace('_', ' ')}${req.body.reply ? ': ' + req.body.reply : ''}`, { type: 'support', link: '/customer/support' });
  res.json(c);
}));

// ---------- notifications broadcast & settings ----------
r.post('/broadcast', wrap(async (req, res) => {
  const { title, message, role } = req.body; need({ title, message });
  const users = await User.find({ blocked: false, ...(role && { role }) }).select('_id');
  await Promise.all(users.map(u => notify(u._id, title, message, { type: 'broadcast' }))); res.json({ sent: users.length });
}));
const KEYS = { platformName: 'SAHULAT', commissionPercent: 10, cancelFeePercent: 10 };
r.get('/settings', wrap(async (req, res) => { const o = {}; for (const k of Object.keys(KEYS)) o[k] = await Setting.get(k, KEYS[k]); res.json(o); }));
r.put('/settings', wrap(async (req, res) => {
  for (const k of Object.keys(KEYS)) if (req.body[k] !== undefined) {
    const v = k === 'platformName' ? String(req.body[k]).slice(0, 40) : Number(req.body[k]);
    if (k !== 'platformName' && !(v >= 0 && v <= 100)) throw new ApiError(400, `${k} must be 0-100`);
    await Setting.updateOne({ key: k }, { value: v }, { upsert: true });
  }
  const o = {}; for (const k of Object.keys(KEYS)) o[k] = await Setting.get(k, KEYS[k]); res.json(o);
}));

// ---------- exports (CSV / PDF) ----------
r.get('/export/:type', wrap(async (req, res) => {
  const { type } = req.params, format = req.query.format, d = x => x?.toISOString().slice(0, 16);
  let rows, cols;
  if (type === 'users') { rows = (await User.find(userFilter(req.query))).map(u => ({ name: u.name, email: u.email, role: u.role, phone: u.phone || '', verification: u.role === 'provider' ? u.verification : '', blocked: u.blocked, wallet: u.wallet, joined: d(u.createdAt) })); cols = ['name', 'email', 'role', 'phone', 'verification', 'blocked', 'wallet', 'joined']; }
  else if (type === 'bookings') { rows = (await Booking.find(await bookingFilter(req.query)).populate('customer', 'name').populate('provider', 'name')).map(b => ({ bookingId: b.bookingId, service: b.serviceTitle, customer: b.customer?.name, provider: b.provider?.name, date: b.date, slot: b.slot, status: b.status, payment: b.paymentStatus, price: b.price, commission: b.commission })); cols = ['bookingId', 'service', 'customer', 'provider', 'date', 'slot', 'status', 'payment', 'price', 'commission']; }
  else if (type === 'transactions') { rows = (await Transaction.find(await txFilter(req.query)).populate('user', 'name')).map(t => ({ date: d(t.createdAt), ref: t.ref, user: t.user?.name, type: t.type, direction: t.direction, amount: t.amount, simulated: t.simulated })); cols = ['date', 'ref', 'user', 'type', 'direction', 'amount', 'simulated']; }
  else throw new ApiError(400, 'Unknown export type');
  sendExport(res, { rows, cols, name: `sahulat-${type}`, format, title: `SAHULAT ${type} report` });
}));
module.exports = r;
