const { Schema, model } = require('mongoose');
const STATUSES = ['pending', 'accepted', 'in_progress', 'completed', 'cancelled', 'rejected'];
const schema = new Schema({
  bookingId: { type: String, unique: true, required: true },
  customer: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  provider: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  service: { type: Schema.Types.ObjectId, ref: 'Service', required: true },
  serviceTitle: String,
  category: { type: Schema.Types.ObjectId, ref: 'Category' },
  date: { type: String, required: true }, // YYYY-MM-DD
  slot: { type: String, required: true }, // HH:mm
  address: String, notes: String,
  price: { type: Number, required: true },
  commission: { type: Number, default: 0 },
  status: { type: String, enum: STATUSES, default: 'pending' },
  paymentStatus: { type: String, enum: ['paid', 'partially_refunded', 'refunded'], default: 'paid' },
  // append-only audit trail
  history: [{ _id: false, status: String, by: Schema.Types.ObjectId, role: String, note: String, at: { type: Date, default: Date.now } }],
  slotLock: { type: Boolean, default: true }, // true while booking occupies the provider's slot
  idempotencyKey: String,
  reviewed: { type: Boolean, default: false },
  completedAt: Date
}, { timestamps: true });
// Slot-conflict prevention enforced by MongoDB itself: one ACTIVE booking per provider/date/slot
schema.index({ provider: 1, date: 1, slot: 1 }, { unique: true, partialFilterExpression: { slotLock: true } });
schema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });
// Immutable status history: it can only grow through $push
schema.pre('save', function (next) { if (!this.isNew && this.isModified('history')) return next(new Error('Booking history is immutable')); next(); });
schema.pre(['findOneAndUpdate', 'updateOne', 'updateMany'], function (next) {
  const u = this.getUpdate() || {};
  if (u.history || (u.$set && u.$set.history) || (u.$pull && u.$pull.history) || (u.$unset && u.$unset.history) || (u.$pop && u.$pop.history)) return next(new Error('Booking history is immutable'));
  next();
});
module.exports = model('Booking', schema);
module.exports.STATUSES = STATUSES;
