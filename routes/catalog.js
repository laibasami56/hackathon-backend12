const r = require('express').Router();
const Category = require('../models/Category'), Service = require('../models/Service'), User = require('../models/User'), Booking = require('../models/Booking'), Review = require('../models/Review');
const { protect } = require('../middleware/auth');
const { wrap, ApiError, esc } = require('../utils/helpers');
const { freeSlots } = require('../services/bookingService');
const { visibleServices, okProviders } = require('../services/catalogService');

r.get('/categories', wrap(async (req, res) => res.json(await Category.find({ active: true }).sort('name'))));

r.get('/services', protect, wrap(async (req, res) => {
  const { search, category, minPrice, maxPrice, minRating, sort, provider } = req.query;
  const f = {};
  if (category) f.category = category;
  if (provider) f.provider = provider;
  if (minPrice || maxPrice) f.price = { ...(minPrice && { $gte: +minPrice }), ...(maxPrice && { $lte: +maxPrice }) };
  if (minRating) f.rating = { $gte: +minRating };
  if (search) {
    const rx = new RegExp(esc(search), 'i');
    const pm = (await okProviders()).filter(p => rx.test(p.name)).map(p => p._id);
    f.$or = [{ title: rx }, { description: rx }, { provider: { $in: pm } }];
  }
  const sorts = { price_asc: 'price', price_desc: '-price', newest: '-createdAt', rating: '-rating -ratingCount' };
  res.json(await visibleServices(f, { sort: sorts[sort] || sorts.rating }));
}));

r.get('/services/:id/slots', protect, wrap(async (req, res) => {
  const s = await Service.findById(req.params.id); if (!s) throw new ApiError(404, 'Service not found');
  res.json(await freeSlots(s.provider, req.query.date));
}));

// Directory of all bookable providers (verified + not blocked) with their services summary
r.get('/providers', protect, wrap(async (req, res) => {
  const { search, category } = req.query;
  const f = { role: 'provider', verification: 'verified', blocked: false };
  if (category) f.category = category;
  if (search) { const rx = new RegExp(esc(search), 'i'); f.$or = [{ name: rx }, { bio: rx }, { city: rx }]; }
  const providers = await User.find(f).select('name avatar bio city rating ratingCount verification category createdAt').populate('category', 'name icon').sort('-rating -ratingCount').limit(100);
  const svc = await Service.aggregate([{ $match: { active: true, provider: { $in: providers.map(p => p._id) } } }, { $group: { _id: '$provider', n: { $sum: 1 }, from: { $min: '$price' } } }]);
  const map = Object.fromEntries(svc.map(s => [String(s._id), s]));
  res.json(providers.map(p => ({ ...p.toObject(), servicesCount: map[String(p._id)]?.n || 0, startingPrice: map[String(p._id)]?.from || 0 })));
}));

r.get('/providers/:id', protect, wrap(async (req, res) => {
  const p = await User.findOne({ _id: req.params.id, role: 'provider' }).select('name avatar bio city rating ratingCount verification category createdAt').populate('category', 'name icon');
  if (!p) throw new ApiError(404, 'Provider not found');
  const [services, reviews] = await Promise.all([
    Service.find({ provider: p._id, active: true }).populate('category', 'name icon'),
    Review.find({ provider: p._id }).sort('-createdAt').limit(20).populate('customer', 'name')
  ]);
  res.json({ provider: p, services, reviews });
}));

// Smart recommendations: categories you booked before, then top-rated overall
r.get('/recommendations', protect, wrap(async (req, res) => {
  const past = await Booking.find({ customer: req.user._id }).distinct('category');
  let items = past.length ? await visibleServices({ category: { $in: past } }, { limit: 6 }) : [];
  const reason = items.length ? 'Because you booked these categories before' : 'Top rated on SAHULAT';
  if (items.length < 6) {
    const have = items.map(i => i._id);
    items = items.concat(await visibleServices({ _id: { $nin: have } }, { limit: 6 - items.length }));
  }
  res.json(items.map(i => ({ ...i.toObject(), reason: past.some(c => String(c) === String(i.category?._id)) ? 'Because you booked these categories before' : 'Top rated on SAHULAT' })));
}));

r.get('/favourites', protect, wrap(async (req, res) => {
  const u = await User.findById(req.user._id).populate({ path: 'favourites', select: 'name avatar rating ratingCount city verification category', populate: { path: 'category', select: 'name icon' } });
  res.json(u.favourites);
}));
r.post('/favourites/:providerId', protect, wrap(async (req, res) => {
  const p = await User.findOne({ _id: req.params.providerId, role: 'provider' }); if (!p) throw new ApiError(404, 'Provider not found');
  const has = req.user.favourites.some(f => String(f) === String(p._id));
  const u = await User.findByIdAndUpdate(req.user._id, has ? { $pull: { favourites: p._id } } : { $addToSet: { favourites: p._id } }, { new: true });
  res.json({ favourites: u.favourites, added: !has });
}));
module.exports = r;
