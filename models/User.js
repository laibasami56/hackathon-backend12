const { Schema, model } = require('mongoose');
const bcrypt = require('bcryptjs');
const schema = new Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true, select: false },
  role: { type: String, enum: ['customer', 'provider', 'admin'], default: 'customer' },
  phone: String, address: String, city: String, avatar: String, bio: String,
  wallet: { type: Number, default: 0, min: 0 },
  blocked: { type: Boolean, default: false },
  // provider-only fields
  category: { type: Schema.Types.ObjectId, ref: 'Category' },
  verification: { type: String, enum: ['unverified', 'pending', 'verified', 'rejected'], default: 'unverified' },
  documents: [{ name: String, url: String, uploadedAt: { type: Date, default: Date.now } }],
  availability: {
    days: { type: [Number], default: [1, 2, 3, 4, 5, 6] }, // 0 = Sunday
    slots: { type: [String], default: ['09:00', '10:00', '11:00', '12:00', '14:00', '15:00', '16:00', '17:00'] }
  },
  rating: { type: Number, default: 0 }, ratingCount: { type: Number, default: 0 },
  favourites: [{ type: Schema.Types.ObjectId, ref: 'User' }]
}, { timestamps: true });
schema.pre('save', async function (next) { if (this.isModified('password')) this.password = await bcrypt.hash(this.password, 10); next(); });
schema.methods.matches = function (pw) { return bcrypt.compare(pw, this.password); };
module.exports = model('User', schema);
