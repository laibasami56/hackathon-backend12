const { Schema, model } = require('mongoose');
const Setting = model('Setting', new Schema({ key: { type: String, unique: true }, value: Schema.Types.Mixed }));
Setting.get = async (key, def) => { const s = await Setting.findOne({ key }); return s ? s.value : def; };
module.exports = Setting;
