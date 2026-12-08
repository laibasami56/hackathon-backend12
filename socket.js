const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const User = require('./models/User');
let io;
exports.init = (server, origins) => {
  io = new Server(server, { cors: { origin: origins, credentials: true } });
  // Every socket must present a valid JWT
  io.use(async (socket, next) => {
    try {
      const { id } = jwt.verify(socket.handshake.auth?.token, process.env.JWT_SECRET);
      const u = await User.findById(id);
      if (!u || u.blocked) throw new Error('x');
      socket.user = u; next();
    } catch { next(new Error('Unauthorized')); }
  });
  io.on('connection', s => { s.join('user:' + s.user.id); if (s.user.role === 'admin') s.join('admins'); });
};
exports.emitUser = (id, ev, data) => io && io.to('user:' + id).emit(ev, data);
exports.emitAll = (ev, data) => io && io.emit(ev, data);
exports.emitAdmins = (ev, data) => io && io.to('admins').emit(ev, data);
