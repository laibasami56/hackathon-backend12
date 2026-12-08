const r = require('express').Router();
const Transaction = require('../models/Transaction'), User = require('../models/User');
const { protect, allow } = require('../middleware/auth');
const { wrap, need, ApiError, esc, sendExport } = require('../utils/helpers');
const { moveWallet } = require('../services/bookingService');
const notify = require('../services/notify');

const filterOf = req => {
  const f = { user: req.user._id }; const { type, from, to, search } = req.query;
  if (type) f.type = type;
  if (from || to) f.createdAt = { ...(from && { $gte: new Date(from) }), ...(to && { $lte: new Date(to + 'T23:59:59') }) };
  if (search) f.$or = [{ ref: new RegExp(esc(search), 'i') }, { note: new RegExp(esc(search), 'i') }];
  return f;
};
r.get('/', protect, allow('customer', 'provider'), wrap(async (req, res) => {
  const [u, transactions] = await Promise.all([User.findById(req.user._id), Transaction.find(filterOf(req)).sort('-createdAt').limit(200).populate('booking', 'bookingId')]);
  res.json({ balance: u.wallet, transactions });
}));

// SIMULATED add-money: no real payment gateway is called
r.post('/topup', protect, allow('customer'), wrap(async (req, res) => {
  const amount = Number(req.body.amount), { method = 'Simulated Card', idempotencyKey } = req.body; need({ idempotencyKey });
  if (!Number.isFinite(amount) || amount < 10 || amount > 100000) throw new ApiError(400, 'Amount must be between 10 and 100,000');
  const key = `topup:${req.user._id}:${idempotencyKey}`;
  const existing = await Transaction.findOne({ idempotencyKey: key });
  if (existing) return res.json({ transaction: existing, balance: (await User.findById(req.user._id)).wallet, duplicate: true });
  const transaction = await moveWallet(req.user._id, amount, { type: 'topup', note: `SIMULATED top-up via ${method}`, key });
  await notify(req.user._id, 'Wallet topped up', `PKR ${amount} added (simulated)`, { type: 'wallet', link: '/customer/wallet' });
  res.status(201).json({ transaction, balance: transaction.balanceAfter });
}));

r.get('/export', protect, allow('customer', 'provider'), wrap(async (req, res) => {
  const tx = await Transaction.find(filterOf(req)).sort('-createdAt').populate('booking', 'bookingId');
  const rows = tx.map(t => ({ date: t.createdAt.toISOString().slice(0, 16), ref: t.ref, type: t.type, direction: t.direction, amount: t.amount, balanceAfter: t.balanceAfter, booking: t.booking?.bookingId || '', note: t.note }));
  sendExport(res, { rows, cols: ['date', 'ref', 'type', 'direction', 'amount', 'balanceAfter', 'booking', 'note'], name: 'transactions', format: req.query.format, title: `${req.user.name} - Transactions` });
}));
module.exports = r;
