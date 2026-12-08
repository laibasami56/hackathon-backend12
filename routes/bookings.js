const r = require('express').Router();
const QRCode = require('qrcode'), PDFDocument = require('pdfkit');
const Booking = require('../models/Booking'), Service = require('../models/Service'), Transaction = require('../models/Transaction');
const { protect, allow } = require('../middleware/auth');
const { wrap, need, ApiError, bookingCode, esc } = require('../utils/helpers');
const { moveWallet, freeSlots, transition } = require('../services/bookingService');
const notify = require('../services/notify');
const { emitUser, emitAdmins } = require('../socket');

const pop = q => q.populate('customer', 'name phone avatar').populate('provider', 'name phone avatar rating verification').populate('service', 'title').populate('category', 'name icon');
const mine = (b, u) => u.role === 'admin' || String(b.customer._id || b.customer) === String(u._id) || String(b.provider._id || b.provider) === String(u._id);

r.post('/', protect, allow('customer'), wrap(async (req, res) => {
  const { serviceId, date, slot, address, notes, idempotencyKey } = req.body;
  need({ serviceId, date, slot, address, idempotencyKey });
  const key = `${req.user._id}:${idempotencyKey}`;
  const dup = await Booking.findOne({ idempotencyKey: key });
  if (dup) return res.json({ booking: await pop(Booking.findById(dup._id)), duplicate: true });
  const service = await Service.findById(serviceId).populate('provider');
  if (!service || !service.active) throw new ApiError(404, 'Service not available');
  const p = service.provider;
  if (p.verification !== 'verified' || p.blocked) throw new ApiError(400, 'This provider is not available for booking');
  const { slots } = await freeSlots(p._id, date);
  const s = slots.find(x => x.time === slot);
  if (!s || !s.available) throw new ApiError(409, 'That slot is not available. Please pick another.');
  // 1) pay from wallet (atomic, can't overdraw)  2) create booking  3) auto-refund if creation fails
  const tx = await moveWallet(req.user._id, -service.price, { type: 'payment', note: `Payment for ${service.title} - simulated`, key: `pay:${key}` });
  let booking;
  try {
    booking = await Booking.create({ bookingId: bookingCode(), customer: req.user._id, provider: p._id, service: service._id, serviceTitle: service.title, category: service.category, date, slot, address, notes, price: service.price, idempotencyKey: key, history: [{ status: 'pending', by: req.user._id, role: 'customer', note: 'Booking created and paid from wallet (simulated)' }] });
  } catch (e) {
    await moveWallet(req.user._id, service.price, { type: 'refund', note: 'Automatic refund: booking could not be created' });
    if (e.code === 11000) throw new ApiError(409, 'That slot was just taken. Please pick another.');
    throw e;
  }
  tx.booking = booking._id; await tx.save();
  await notify(p._id, 'New booking request', `${req.user.name} booked ${service.title} on ${date} at ${slot}`, { type: 'booking', link: '/provider/jobs' });
  [req.user._id, p._id].forEach(id => emitUser(id, 'booking:update', { _id: booking._id, status: 'pending' })); emitAdmins('booking:update', { _id: booking._id, status: 'pending' });
  await notify(req.user._id, 'Booking placed', `Your booking ${booking.bookingId} for ${service.title} is sent to ${p.name}. We will tell you as soon as they respond.`, { type: 'booking', link: '/customer/bookings' });
  res.status(201).json({ booking: await pop(Booking.findById(booking._id)) });
}));

r.get('/', protect, allow('customer', 'provider'), wrap(async (req, res) => {
  const { status, search } = req.query;
  const f = { [req.user.role]: req.user._id };
  if (status) f.status = status;
  if (search) f.$or = [{ bookingId: new RegExp(esc(search), 'i') }, { serviceTitle: new RegExp(esc(search), 'i') }];
  res.json(await pop(Booking.find(f).sort('-createdAt').limit(200)));
}));

r.get('/:id', protect, wrap(async (req, res) => {
  const b = await pop(Booking.findById(req.params.id)); if (!b) throw new ApiError(404, 'Booking not found');
  if (!mine(b, req.user)) throw new ApiError(403, 'Not your booking');
  res.json(b);
}));

// customer: cancel | provider: accept/reject/start/complete | admin: anything valid
r.patch('/:id/status', protect, allow('customer', 'provider'), wrap(async (req, res) => {
  const { status, note } = req.body; need({ status });
  const b = await Booking.findById(req.params.id); if (!b) throw new ApiError(404, 'Booking not found');
  if (!mine(b, req.user)) throw new ApiError(403, 'Not your booking');
  const allowed = { customer: ['cancelled'], provider: ['accepted', 'rejected', 'in_progress', 'completed'] };
  if (!allowed[req.user.role].includes(status)) throw new ApiError(403, `A ${req.user.role} cannot set status "${status}"`);
  res.json(await pop(Booking.findById((await transition(b, status, { user: req.user, note }))._id)));
}));

r.patch('/:id/reschedule', protect, allow('customer'), wrap(async (req, res) => {
  const { date, slot } = req.body; need({ date, slot });
  const b = await Booking.findById(req.params.id); if (!b) throw new ApiError(404, 'Booking not found');
  if (String(b.customer) !== String(req.user._id)) throw new ApiError(403, 'Not your booking');
  if (!['pending', 'accepted'].includes(b.status)) throw new ApiError(400, 'Only pending or accepted bookings can be rescheduled');
  if (date === b.date && slot === b.slot) throw new ApiError(400, 'Choose a different date or slot');
  const s = (await freeSlots(b.provider, date)).slots.find(x => x.time === slot);
  if (!s || !s.available) throw new ApiError(409, 'That slot is not available');
  let nb;
  try {
    nb = await Booking.findOneAndUpdate({ _id: b._id, status: b.status }, { $set: { date, slot, status: 'pending' }, $push: { history: { status: 'pending', by: req.user._id, role: 'customer', note: `Rescheduled from ${b.date} ${b.slot} to ${date} ${slot}; awaiting provider confirmation`, at: new Date() } } }, { new: true });
  } catch (e) { if (e.code === 11000) throw new ApiError(409, 'That slot was just taken'); throw e; }
  if (!nb) throw new ApiError(409, 'Booking changed. Refresh and retry.');
  await notify(b.provider, 'Booking rescheduled', `${b.bookingId} moved to ${date} at ${slot}. Please confirm.`, { type: 'booking', link: '/provider/jobs' });
  [b.customer, b.provider].forEach(id => emitUser(id, 'booking:update', { _id: b._id }));
  res.json(await pop(Booking.findById(nb._id)));
}));

// PDF receipt with QR code (QR points to the public verification page)
r.get('/:id/receipt', protect, wrap(async (req, res) => {
  const b = await pop(Booking.findById(req.params.id)); if (!b) throw new ApiError(404, 'Booking not found');
  if (!mine(b, req.user)) throw new ApiError(403, 'Not your booking');
  const client = (process.env.CLIENT_URL || 'http://localhost:5173').split(',')[0].trim();
  const qr = await QRCode.toDataURL(`${client}/verify/${b.bookingId}`, { margin: 1, width: 180 });
  const txs = await Transaction.find({ booking: b._id }).sort('createdAt');
  const doc = new PDFDocument({ margin: 50 });
  res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `attachment; filename=receipt-${b.bookingId}.pdf`);
  doc.pipe(res);
  doc.fontSize(22).fillColor('#2e9e0f').text('SAHULAT', { continued: true }).fillColor('#000').fontSize(12).text('   Booking Receipt');
  doc.moveDown(0.3).fontSize(9).fillColor('#b00').text('SIMULATED PAYMENT - no real money was charged').fillColor('#000').moveDown();
  doc.fontSize(11);
  [['Booking ID', b.bookingId], ['Service', b.serviceTitle], ['Customer', b.customer.name], ['Provider', b.provider.name], ['Date / time', `${b.date} at ${b.slot}`], ['Address', b.address], ['Status', b.status], ['Payment', b.paymentStatus], ['Amount', `PKR ${b.price}`], ['Platform commission', `PKR ${b.commission}`]].forEach(([k, v]) => doc.text(`${k}: `, { continued: true }).font('Helvetica-Bold').text(String(v ?? '-')).font('Helvetica'));
  doc.moveDown().fontSize(12).text('Transactions');
  doc.fontSize(9); txs.forEach(t => doc.text(`${t.createdAt.toISOString().slice(0, 16)}  ${t.ref}  ${t.type}  ${t.direction === 'debit' ? '-' : '+'}${t.amount}`));
  doc.moveDown().image(Buffer.from(qr.split(',')[1], 'base64'), { width: 110 });
  doc.fontSize(8).text('Scan to verify this booking');
  doc.end();
}));
module.exports = r;
