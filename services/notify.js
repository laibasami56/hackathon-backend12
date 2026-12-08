const Notification = require('../models/Notification');
const { emitUser } = require('../socket');
// Saves a notification and pushes it (plus the new unread count) over Socket.IO
module.exports = async (userId, title, message, { type = 'info', link } = {}) => {
  const n = await Notification.create({ user: userId, title, message, type, link });
  emitUser(userId, 'notification', n);
  emitUser(userId, 'unread', await Notification.countDocuments({ user: userId, read: false }));
  return n;
};
