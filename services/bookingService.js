const User = require('../models/User'), Booking = require('../models/Booking'), Transaction = require('../models/Transaction'), Setting = require('../models/Setting');
const { ApiError, round, txnRef } = require('../utils/helpers');
const notify = require('./notify');
const { emitUser, emitAdmins } = require('../socket');

const FLOW = { pending: ['accepted', 'rejected', 'cancelled'], accepted: ['in_progress', 'cancelled'], in_progress: ['completed'], completed: [], cancelled: [], rejected: [] };

// Moves money in/out of a wallet atomically and records a transaction.
// A debit can never overdraw: the filter requires wallet >= amount.
async function moveWallet(userId, delta, { type, booking, note, key }) {
  delta = round(delta);
  if (key && await Transaction.findOne({ idempotencyKey: key })) throw new ApiError(409, 'Duplicate request ignored (idempotency)');
  const filter = delta < 0 ? { _id: userId, wallet: { $gte: -delta } } : { _id: userId };
  const u = await User.findOneAndUpdate(filter, { $inc: { wallet: delta } }, { new: true });
  if (!u) throw new ApiError(402, 'Insufficient wallet balance. Please add money first.');
  try {
    return await Transaction.create({ user: userId, type, direction: delta < 0 ? 'debit' : 'credit', amount: Math.abs(delta), balanceAfter: u.wallet, booking, note, ref: txnRef(), ...(key && { idempotencyKey: key }) });
  } catch (e) {
    await User.updateOne({ _id: userId }, { $inc: { wallet: -delta } }); // undo
    if (e.code === 11000) throw new ApiError(409, 'Duplicate request ignored (idempotency)');
    throw e;
  }
}

// Available slots for a provider on a date (respects weekly availability, booked slots and past times)
async function freeSlots(providerId, date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new ApiError(400, 'Date must be YYYY-MM-DD');
  const p = await User.findById(providerId);
  const d = new Date(date + 'T00:00:00'), now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (isNaN(d) || d < today) throw new ApiError(400, 'Please choose today or a future date');
  if (!p.availability.days.includes(d.getDay())) return { slots: [] };
  const taken = await Booking.find({ provider: providerId, date, slotLock: true }).distinct('slot');
  const isToday = d.getTime() === today.getTime();
  const slots = p.availability.slots.slice().sort().map(time => ({
    time, available: !taken.includes(time) && !(isToday && Number(time.slice(0, 2)) <= now.getHours())
  }));
  return { slots };
}

async function announce(b, to, user) {
  const label = to.replace('_', ' ');
  const title = b.serviceTitle || 'your service';
  const CUSTOMER = {
    accepted: ['Booking accepted', `Good news! Your provider accepted ${title} (${b.bookingId}).`],
    in_progress: ['Work started', `Your provider has started working on ${title} (${b.bookingId}).`],
    completed: ['Work completed', `${title} (${b.bookingId}) has been completed. Please rate your provider!`],
    rejected: ['Booking rejected', `Sorry, your provider could not take ${title} (${b.bookingId}). A refund was sent to your wallet.`],
    cancelled: ['Booking cancelled', `${title} (${b.bookingId}) was cancelled. Refund sent to your wallet (simulated).`]
  };
  const [ct, cm] = CUSTOMER[to] || [`Booking ${label}`, `Booking ${b.bookingId} is now ${label}`];
  if (String(user._id) !== String(b.customer)) await notify(b.customer, ct, cm, { type: 'booking', link: '/customer/bookings' });
  if (String(user._id) !== String(b.provider)) await notify(b.provider, `Booking ${label}`, `Booking ${b.bookingId} is now ${label}`, { type: 'booking', link: '/provider/jobs' });
  const payload = { _id: b._id, status: b.status, title, bookingId: b.bookingId };
  [b.customer, b.provider].forEach(id => emitUser(id, 'booking:update', payload));
  if (to === 'completed') emitUser(b.customer, 'booking:completed', payload);
  emitAdmins('booking:update', payload);
}

// Single place where booking status changes (and money moves). History is only ever $push'ed.
async function transition(b, to, { user, note }) {
  const from = b.status;
  const ok = FLOW[from].includes(to) || (user.role === 'admin' && from === 'in_progress' && to === 'cancelled');
  if (!ok) throw new ApiError(400, `Cannot change status from "${from}" to "${to}"`);
  const upd = { status: to }; let refund = 0, fee = 0, earning = 0;
  if (to === 'cancelled' || to === 'rejected') {
    upd.slotLock = false;
    if (user.role === 'customer' && from === 'accepted') fee = round(b.price * (await Setting.get('cancelFeePercent', 10)) / 100);
    refund = round(b.price - fee); upd.commission = fee; upd.paymentStatus = fee ? 'partially_refunded' : 'refunded';
  }
  if (to === 'completed') {
    fee = round(b.price * (await Setting.get('commissionPercent', 10)) / 100); earning = round(b.price - fee);
    upd.commission = fee; upd.slotLock = false; upd.completedAt = new Date();
  }
  // Atomic guard: only succeeds if status is still `from` (prevents double refunds/earnings)
  const nb = await Booking.findOneAndUpdate({ _id: b._id, status: from }, { $set: upd, $push: { history: { status: to, by: user._id, role: user.role, note, at: new Date() } } }, { new: true });
  if (!nb) throw new ApiError(409, 'Booking was already updated. Please refresh.');
  if (refund > 0) await moveWallet(b.customer, refund, { type: 'refund', booking: b._id, note: `Refund for ${b.bookingId}${fee ? ` (cancellation fee ${fee})` : ''} - simulated`, key: `refund:${b._id}` });
  if (earning > 0) await moveWallet(b.provider, earning, { type: 'earning', booking: b._id, note: `Earning for ${b.bookingId} (platform commission ${fee})`, key: `earn:${b._id}` });
  await announce(nb, to, user);
  return nb;
}

// Admin refund of an already COMPLETED booking: provider's earning is reversed, customer gets the full price
async function refundCompleted(b, user, note) {
  if (b.status !== 'completed' || b.paymentStatus !== 'paid') throw new ApiError(400, 'Only paid, completed bookings can be refunded this way');
  const earning = round(b.price - b.commission);
  await moveWallet(b.provider, -earning, { type: 'refund', booking: b._id, note: `Reversal of earning for ${b.bookingId} (admin refund)`, key: `revert:${b._id}` });
  await moveWallet(b.customer, b.price, { type: 'refund', booking: b._id, note: `Admin refund for ${b.bookingId} - simulated`, key: `adminrefund:${b._id}` });
  const nb = await Booking.findByIdAndUpdate(b._id, { $set: { paymentStatus: 'refunded' }, $push: { history: { status: 'completed', by: user._id, role: 'admin', note: note || 'Admin refund issued', at: new Date() } } }, { new: true });
  await announce(nb, 'refunded', user);
  return nb;
}
module.exports = { FLOW, moveWallet, freeSlots, transition, refundCompleted };
