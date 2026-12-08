// npm run postman  -> writes ../SAHULAT.postman_collection.json
const fs = require('fs');
const E = (folder, name, method, path, body, auth = true) => ({ folder, name, method, path, body, auth });
const L = [
  E('Auth', 'Register customer', 'POST', '/auth/register', { name: 'Test User', email: 'test@sahulat.pk', password: 'Test@123', role: 'customer' }, false),
  E('Auth', 'Register admin (invite code)', 'POST', '/auth/register', { name: 'New Admin', email: 'admin2@sahulat.pk', password: 'Admin@123', role: 'admin', inviteCode: '{{adminInvite}}' }, false),
  E('Auth', 'Login (saves token)', 'POST', '/auth/login', { email: 'customer@sahulat.pk', password: 'Customer@123' }, false),
  E('Auth', 'Me', 'GET', '/auth/me'), E('Auth', 'Update profile', 'PUT', '/auth/me', { name: 'Ayesha Customer', city: 'Karachi' }),
  E('Auth', 'Change password', 'PUT', '/auth/me/password', { currentPassword: 'old', newPassword: 'new123' }),
  E('Catalog', 'Categories', 'GET', '/catalog/categories', null, false), E('Catalog', 'Services (filters)', 'GET', '/catalog/services?search=ac&sort=price_asc'),
  E('Catalog', 'Slots', 'GET', '/catalog/services/{{serviceId}}/slots?date=2026-12-20'), E('Catalog', 'Provider profile', 'GET', '/catalog/providers/{{providerId}}'),
  E('Catalog', 'Recommendations', 'GET', '/catalog/recommendations'), E('Catalog', 'Toggle favourite', 'POST', '/catalog/favourites/{{providerId}}'), E('Catalog', 'Favourites', 'GET', '/catalog/favourites'),
  E('Bookings', 'Create booking', 'POST', '/bookings', { serviceId: '{{serviceId}}', date: '2026-12-20', slot: '10:00', address: 'House 1, Karachi', notes: '', idempotencyKey: 'demo-key-1' }),
  E('Bookings', 'My bookings', 'GET', '/bookings'), E('Bookings', 'Booking detail', 'GET', '/bookings/{{bookingId}}'),
  E('Bookings', 'Update status (accept/cancel...)', 'PATCH', '/bookings/{{bookingId}}/status', { status: 'accepted' }),
  E('Bookings', 'Reschedule', 'PATCH', '/bookings/{{bookingId}}/reschedule', { date: '2026-12-21', slot: '11:00' }),
  E('Bookings', 'Receipt PDF', 'GET', '/bookings/{{bookingId}}/receipt'), E('Bookings', 'Public verify', 'GET', '/verify/{{bookingCode}}', null, false),
  E('Wallet', 'Wallet + transactions', 'GET', '/wallet'), E('Wallet', 'Top-up (simulated)', 'POST', '/wallet/topup', { amount: 1000, method: 'Simulated Card', idempotencyKey: 'topup-1' }), E('Wallet', 'Export CSV', 'GET', '/wallet/export?format=csv'),
  E('Reviews', 'Review a booking', 'POST', '/reviews/booking/{{bookingId}}', { rating: 5, comment: 'Great work' }), E('Reviews', 'Provider reviews', 'GET', '/reviews/mine'),
  E('Notifications', 'List', 'GET', '/notifications'), E('Notifications', 'Read all', 'PATCH', '/notifications/read-all'),
  E('Support', 'Create ticket', 'POST', '/support/complaints', { subject: 'Help', message: 'I need help' }), E('Support', 'My tickets', 'GET', '/support/complaints'), E('Support', 'AI assistant', 'POST', '/support/assistant', { message: 'I need a plumber' }),
  E('Provider', 'My services', 'GET', '/provider/services'), E('Provider', 'Create service', 'POST', '/provider/services', { title: 'New service', price: 1000, category: '{{categoryId}}' }),
  E('Provider', 'Stats', 'GET', '/provider/stats'), E('Provider', 'Availability', 'PUT', '/provider/availability', { days: [1, 2, 3, 4, 5], slots: ['09:00', '10:00', '11:00'] }), E('Provider', 'Calendar', 'GET', '/provider/calendar'),
  E('Admin', 'Stats', 'GET', '/admin/stats'), E('Admin', 'Users', 'GET', '/admin/users?role=provider'), E('Admin', 'Verify provider', 'PATCH', '/admin/users/{{providerId}}', { verification: 'verified' }),
  E('Admin', 'Adjust wallet', 'POST', '/admin/users/{{userId}}/wallet', { amount: 500, note: 'Goodwill' }), E('Admin', 'Bookings', 'GET', '/admin/bookings?status=pending'),
  E('Admin', 'Refund booking', 'POST', '/admin/bookings/{{bookingId}}/refund', {}), E('Admin', 'Transactions', 'GET', '/admin/transactions'), E('Admin', 'Complaints', 'GET', '/admin/complaints'),
  E('Admin', 'Settings', 'GET', '/admin/settings'), E('Admin', 'Broadcast', 'POST', '/admin/broadcast', { title: 'Hello', message: 'Platform update', role: 'customer' }), E('Admin', 'Export bookings PDF', 'GET', '/admin/export/bookings?format=pdf')
];
const folders = {};
L.forEach(e => {
  const item = { name: e.name, request: { method: e.method, header: [{ key: 'Content-Type', value: 'application/json' }], url: '{{baseUrl}}/api' + e.path, ...(e.auth ? { auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}', type: 'string' }] } } : { auth: { type: 'noauth' } }), ...(e.body ? { body: { mode: 'raw', raw: JSON.stringify(e.body, null, 2) } } : {}) } };
  if (e.name.startsWith('Login')) item.event = [{ listen: 'test', script: { type: 'text/javascript', exec: ['const j = pm.response.json(); if (j.token) pm.collectionVariables.set("token", j.token);'] } }];
  (folders[e.folder] ||= []).push(item);
});
const out = { info: { name: 'SAHULAT API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' }, variable: ['baseUrl:http://localhost:5000', 'token:', 'adminInvite:SAHULAT-ADMIN-2026', 'serviceId:', 'providerId:', 'bookingId:', 'bookingCode:', 'categoryId:', 'userId:'].map(s => { const i = s.indexOf(':'); return { key: s.slice(0, i), value: s.slice(i + 1) }; }), item: Object.entries(folders).map(([name, item]) => ({ name, item })) };
fs.writeFileSync(__dirname + '/../SAHULAT.postman_collection.json', JSON.stringify(out, null, 2));
console.log('Wrote SAHULAT.postman_collection.json');
