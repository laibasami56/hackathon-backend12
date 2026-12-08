const r = require('express').Router();
const Complaint = require('../models/Complaint'), Booking = require('../models/Booking'), Category = require('../models/Category'), User = require('../models/User'), Setting = require('../models/Setting');
const { protect } = require('../middleware/auth');
const { wrap, need, ApiError, esc } = require('../utils/helpers');
const { visibleServices } = require('../services/catalogService');
const notify = require('../services/notify');

r.post('/complaints', protect, wrap(async (req, res) => {
  const { subject, message, booking } = req.body; need({ subject, message });
  const c = await Complaint.create({ user: req.user._id, subject, message, ...(booking && { booking }) });
  const admins = await User.find({ role: 'admin' }).select('_id');
  await Promise.all(admins.map(a => notify(a._id, 'New support ticket', `${req.user.name}: ${subject}`, { type: 'support', link: '/admin/complaints' })));
  res.status(201).json(c);
}));
r.get('/complaints', protect, wrap(async (req, res) => res.json(await Complaint.find({ user: req.user._id }).sort('-createdAt'))));

// Rule-based assistant. It reads the live catalogue / your wallet / your bookings (no external AI API needed).
const STOP = new Set(['need', 'want', 'find', 'looking', 'someone', 'please', 'help', 'with', 'for', 'the', 'and', 'can', 'you', 'service', 'services', 'book', 'good', 'near', 'any', 'have', 'show', 'recommend', 'best', 'cheap']);
r.post('/assistant', protect, wrap(async (req, res) => {
  const msg = String(req.body.message || '').trim().slice(0, 300).toLowerCase(); if (!msg) throw new ApiError(400, 'Type a message');
  let reply, services = [];
  if (/balance|wallet|top.?up|add money|funds/.test(msg)) reply = `Your wallet balance is PKR ${req.user.wallet}. Add money from the Wallet page (payments are simulated in this app).`;
  else if (/cancel|refund|policy/.test(msg)) reply = `Cancel a pending booking for a full refund. If the provider already accepted, a ${await Setting.get('cancelFeePercent', 10)}% fee applies. Refunds return to your wallet instantly. You can also reschedule from My Bookings.`;
  else if (/status|track|my booking|where is/.test(msg)) {
    const last = await Booking.find({ customer: req.user._id }).sort('-createdAt').limit(3);
    reply = last.length ? 'Your latest bookings:\n' + last.map(b => `• ${b.bookingId} - ${b.serviceTitle} - ${b.status.replace('_', ' ')} (${b.date} ${b.slot})`).join('\n') : 'You have no bookings yet. Browse services to make your first one!';
  } else {
    const tokens = msg.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(t => t.length > 2 && !STOP.has(t));
    if (/recommend|suggest|best|popular/.test(msg) && !tokens.length) services = await visibleServices({}, { limit: 4 });
    else if (tokens.length) {
      const rxs = tokens.map(t => new RegExp(esc(t), 'i'));
      const cats = await Category.find({ name: { $in: rxs } }).select('_id');
      services = await visibleServices({ $or: [{ title: { $in: rxs } }, { description: { $in: rxs } }, ...(cats.length ? [{ category: { $in: cats.map(c => c._id) } }] : [])] }, { limit: 4 });
    }
    reply = services.length ? `Here are the top matches from our live catalogue:` : `I couldn't find a match. Try words like: ${(await Category.find({ active: true }).limit(6)).map(c => c.name.toLowerCase()).join(', ')}. You can also ask about your balance, bookings or cancellation policy.`;
  }
  res.json({ reply, services });
}));
module.exports = r;
