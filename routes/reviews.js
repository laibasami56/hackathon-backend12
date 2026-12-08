const r = require('express').Router();
const Review = require('../models/Review'), Booking = require('../models/Booking'), User = require('../models/User'), Service = require('../models/Service');
const { protect, allow } = require('../middleware/auth');
const { wrap, need, ApiError } = require('../utils/helpers');
const notify = require('../services/notify');

// Rating aggregation for provider + service
async function recalc(providerId, serviceId) {
  const agg = async match => { const [a] = await Review.aggregate([{ $match: match }, { $group: { _id: null, avg: { $avg: '$rating' }, n: { $sum: 1 } } }]); return { rating: a ? Math.round(a.avg * 10) / 10 : 0, ratingCount: a ? a.n : 0 }; };
  await User.findByIdAndUpdate(providerId, await agg({ provider: providerId }));
  await Service.findByIdAndUpdate(serviceId, await agg({ service: serviceId }));
}
r.post('/booking/:id', protect, allow('customer'), wrap(async (req, res) => {
  const rating = Number(req.body.rating); need({ rating });
  if (!(rating >= 1 && rating <= 5)) throw new ApiError(400, 'Rating must be 1 to 5');
  const b = await Booking.findById(req.params.id); if (!b || String(b.customer) !== String(req.user._id)) throw new ApiError(404, 'Booking not found');
  if (b.status !== 'completed') throw new ApiError(400, 'You can only review completed bookings');
  if (b.reviewed) throw new ApiError(409, 'You already reviewed this booking');
  const review = await Review.create({ booking: b._id, customer: req.user._id, provider: b.provider, service: b.service, rating, comment: (req.body.comment || '').slice(0, 500) });
  b.reviewed = true; await b.save(); await recalc(b.provider, b.service);
  await notify(b.provider, 'New review', `${req.user.name} rated you ${rating}/5`, { type: 'review', link: '/provider/reviews' });
  res.status(201).json(review);
}));
r.get('/mine', protect, allow('provider'), wrap(async (req, res) => res.json(await Review.find({ provider: req.user._id }).sort('-createdAt').populate('customer', 'name').populate('service', 'title'))));
module.exports = r; module.exports.recalc = recalc;
