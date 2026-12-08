const { Schema, model } = require('mongoose');
module.exports = model('Category', new Schema({ name: { type: String, required: true, unique: true, trim: true }, icon: { type: String, default: '🛠️' }, active: { type: Boolean, default: true } }, { timestamps: true }));
