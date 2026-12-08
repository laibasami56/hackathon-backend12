const { Schema, model } = require('mongoose');
const schema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: ['topup', 'payment', 'refund', 'earning', 'adjustment'], required: true },
  direction: { type: String, enum: ['credit', 'debit'], required: true },
  amount: { type: Number, required: true },
  balanceAfter: Number,
  booking: { type: Schema.Types.ObjectId, ref: 'Booking' },
  ref: { type: String, unique: true },
  note: String,
  idempotencyKey: String,
  simulated: { type: Boolean, default: true } // every transaction in this app is simulated
}, { timestamps: true });
schema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });
module.exports = model('Transaction', schema);
