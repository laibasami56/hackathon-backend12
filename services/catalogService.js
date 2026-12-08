const Service = require('../models/Service'), User = require('../models/User');
// Only services of verified, unblocked providers are visible to customers
exports.okProviders = () => User.find({ role: 'provider', verification: 'verified', blocked: false }).select('_id name');
exports.visibleServices = async (filter = {}, { sort = '-rating', limit = 60 } = {}) => {
  const ok = await exports.okProviders();
  return Service.find({ active: true, provider: { $in: ok.map(u => u._id) }, ...filter })
    .sort(sort).limit(limit)
    .populate('provider', 'name avatar rating ratingCount city verification')
    .populate('category', 'name icon');
};
