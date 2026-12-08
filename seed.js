// Run once:  npm run seed   -> creates categories, settings and DEMO accounts (safe to re-run)
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('./models/User'), Category = require('./models/Category'), Service = require('./models/Service'), Setting = require('./models/Setting');

const cats = [['Plumbing', '🔧'], ['Electrician', '💡'], ['Home Cleaning', '🧹'], ['AC Repair', '❄️'], ['Carpentry', '🪚'], ['Painting', '🎨'], ['Home Tutor', '📚'], ['Beauty & Salon', '💇']];
const demo = [
  { name: 'Admin Demo', email: 'admin@sahulat.pk', password: 'Admin@123', role: 'admin' },
  { name: 'Ayesha Customer', email: 'customer@sahulat.pk', password: 'Customer@123', role: 'customer', phone: '03001234567', city: 'Karachi', wallet: 5000 },
  { name: 'Bilal Customer', email: 'customer2@sahulat.pk', password: 'Customer@123', role: 'customer', phone: '03007654321', city: 'Karachi', wallet: 2000 }
];
const providers = [
  ['Usman Plumber', 'usman@sahulat.pk', 'Plumbing', [['Leak repair', 1500, 'Fix pipe and tap leaks'], ['Bathroom fitting', 4500, 'Install sinks, taps, commodes']]],
  ['Sara Electric', 'sara@sahulat.pk', 'Electrician', [['Wiring & switches', 2000, 'Safe, certified wiring work'], ['Fan installation', 1200, 'Ceiling & exhaust fans']]],
  ['CleanPro Team', 'cleanpro@sahulat.pk', 'Home Cleaning', [['Deep home cleaning', 6000, 'Full house deep clean'], ['Sofa & carpet cleaning', 3500, 'Shampoo and steam']]],
  ['CoolAir Experts', 'coolair@sahulat.pk', 'AC Repair', [['AC service', 2500, 'Gas check, cleaning, tune-up'], ['AC installation', 5000, 'Split AC installation']]]
];
(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  for (const [name, icon] of cats) await Category.updateOne({ name }, { name, icon }, { upsert: true });
  for (const [k, v] of Object.entries({ platformName: 'SAHULAT', commissionPercent: 10, cancelFeePercent: 10 })) await Setting.updateOne({ key: k }, { $setOnInsert: { value: v } }, { upsert: true });
  for (const d of demo) if (!(await User.findOne({ email: d.email }))) await User.create(d);
  for (const [name, email, catName, svcs] of providers) {
    let p = await User.findOne({ email });
    if (!p) { const c = await Category.findOne({ name: catName }); p = await User.create({ name, email, password: 'Provider@123', role: 'provider', category: c._id, verification: 'verified', city: 'Karachi', phone: '0300' + Math.floor(1000000 + Math.random() * 8999999), bio: `Professional ${catName.toLowerCase()} services across Karachi.` });
      for (const [title, price, description] of svcs) await Service.create({ provider: p._id, category: c._id, title, price, description }); }
  }
  console.log('Seed complete. Demo logins:\n admin@sahulat.pk / Admin@123\n customer@sahulat.pk / Customer@123\n usman@sahulat.pk / Provider@123 (also sara@, cleanpro@, coolair@)');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
