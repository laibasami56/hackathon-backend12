require('dotenv').config();
const express = require('express'), cors = require('cors'), helmet = require('helmet');
const http = require('http'), path = require('path'), mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');
const { init } = require('./socket');
const { notFound, errorHandler } = require('./middleware/error');
const Booking = require('./models/Booking');

const app = express();
const server = http.createServer(app);
const origins = (process.env.CLIENT_URL || 'http://localhost:5173').split(',').map(s => s.trim());

app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: origins, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use('/api/auth/login', rateLimit({ windowMs: 15 * 60 * 1000, max: 50, message: { message: 'Too many login attempts, try again later' } }));

app.get('/', (req, res) => res.json({ ok: true, name: 'SAHULAT API' }));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/catalog', require('./routes/catalog'));
app.use('/api/bookings', require('./routes/bookings'));
app.use('/api/wallet', require('./routes/wallet'));
app.use('/api/reviews', require('./routes/reviews'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/support', require('./routes/support'));
app.use('/api/provider', require('./routes/provider'));
app.use('/api/admin', require('./routes/admin'));
// Public receipt verification (target of the QR code)
app.get('/api/verify/:bookingId', async (req, res, next) => {
  try {
    const b = await Booking.findOne({ bookingId: req.params.bookingId }).populate('service', 'title').populate('provider', 'name');
    if (!b) return res.status(404).json({ message: 'No booking found with this ID' });
    res.json({ bookingId: b.bookingId, service: b.serviceTitle, provider: b.provider?.name, date: b.date, slot: b.slot, status: b.status, paymentStatus: b.paymentStatus, amount: b.price, simulated: true });
  } catch (e) { next(e); }
});
app.use(notFound);
app.use(errorHandler);

init(server, origins);
const PORT = process.env.PORT || 5000;
mongoose.connect(process.env.MONGO_URI)
  .then(() => { console.log('MongoDB connected'); server.listen(PORT, () => console.log(`API running on port ${PORT}`)); })
  .catch(e => { console.error('MongoDB connection failed:', e.message); process.exit(1); });
