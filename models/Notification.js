const { Schema, model } = require('mongoose');
module.exports = model('Notification', new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  title: String, message: String, type: { type: String, default: 'info' }, link: String,
  read: { type: Boolean, default: false }
}, { timestamps: true }));
