const { Schema, model } = require('mongoose');
module.exports = model('Complaint', new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  booking: { type: Schema.Types.ObjectId, ref: 'Booking' },
  subject: { type: String, required: true }, message: { type: String, required: true },
  status: { type: String, enum: ['open', 'in_review', 'resolved'], default: 'open' },
  reply: String
}, { timestamps: true }));
