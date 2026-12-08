const { Schema, model } = require('mongoose');
module.exports = model('Service', new Schema({
  provider: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  category: { type: Schema.Types.ObjectId, ref: 'Category', required: true },
  title: { type: String, required: true, trim: true },
  description: { type: String, default: '' },
  price: { type: Number, required: true, min: 1 },
  durationMins: { type: Number, default: 60 },
  active: { type: Boolean, default: true },
  rating: { type: Number, default: 0 }, ratingCount: { type: Number, default: 0 }
}, { timestamps: true }));
