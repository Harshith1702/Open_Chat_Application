const express = require('express');
const http = require('node:http');
const path = require('node:path');
const { timingSafeEqual } = require('node:crypto');
const { Server } = require('socket.io');

function createChatServer({ externalUrl = process.env.RENDER_EXTERNAL_URL } = {}) {
  const app = express();
  app.disable('x-powered-by');
  const deployment = externalUrl ? new URL(externalUrl) : null;
  if (deployment && !['http:', 'https:'].includes(deployment.protocol)) throw new Error('The deployment URL must use HTTP or HTTPS.');
  const publicOrigin = deployment?.origin || null;
  function requestHost(req) {
    if (typeof req.headers.host !== 'string' || !req.headers.host) return null;
    try {
      const url = new URL('http://' + req.headers.host);
      if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
      if (!/^[a-z0-9.-]+$/i.test(url.hostname) && !/^\[[a-f0-9:]+\]$/i.test(url.hostname)) return null;
      return url.host;
    } catch { return null; }
  }
  app.use((req, res, next) => {
    const host = requestHost(req);
    if (!host) return res.status(400).end('Invalid host');
    const socketHosts = [...new Set([host, ...(publicOrigin ? [new URL(publicOrigin).host] : [])])];
    const socketSources = socketHosts.flatMap(value => ['ws://' + value, 'wss://' + value]).join(' ');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' " + socketSources + "; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    next();
  });
  const server = http.createServer(app);
  const rooms = new Map();
  const origin = (process.env.ALLOWED_ORIGINS || 'http://localhost:4000').split(',').map(s => s.trim());
  if (publicOrigin) origin.push(publicOrigin);
  const io = new Server(server, {
    maxHttpBufferSize: 16 * 1024,
    cors: { origin },
    allowRequest(req, done) {
      const supplied = req.headers.origin;
      if (!supplied) return done(null, true); // Non-browser clients still require room credentials.
      try {
        const parsed = new URL(supplied);
        const allowed = ['http:', 'https:'].includes(parsed.protocol) && parsed.origin === supplied && (parsed.host === requestHost(req) || origin.includes(parsed.origin));
        done(null, allowed);
      } catch { done(null, false); }
    }
  });
  io.engine.on('headers', headers => { headers['Cache-Control'] = 'no-store'; headers['X-Content-Type-Options'] = 'nosniff'; });
  app.use(express.static(path.join(__dirname, 'uiLayer'), {
    maxAge: '1h', setHeaders(res, file) { if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-store'); }
  }));
  app.get('/', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(__dirname, 'uiLayer/homeView.html'));
  });
  const channel = id => 'room:' + id;
  const summary = room => ({ id: room.id, name: room.name, owner: room.owner, isPrivate: true, maxUsers: room.maxUsers, userCount: room.users.length, encryption: { version: 1, salt: room.salt } });
  const details = room => ({ ...summary(room), users: room.users });
  const publish = room => io.to('lobby').emit('room-changed', summary(room));
  const clean = (value, min, max) => typeof value === 'string' && value.trim().length >= min && value.trim().length <= max ? value.trim() : null;
  const validBytes = (value, min, max = min) => {
    if (typeof value !== 'string' || value.length > 8100) return false;
    const bytes = Buffer.from(value, 'base64');
    return bytes.length >= min && bytes.length <= max && bytes.toString('base64') === value;
  };
  function typing(socket, active) {
    const room = rooms.get(socket.data.roomId);
    if (!room || room.typing.has(socket.id) === active) return;
    if (active) room.typing.set(socket.id, socket.data.username);
    else room.typing.delete(socket.id);
    io.to(channel(room.id)).emit('typing-users', [...room.typing.values()]);
  }
  function leave(socket) {
    const id = socket.data.roomId;
    const room = rooms.get(id);
    if (!room) { socket.data.roomId = null; return; }
    typing(socket, false);
    socket.leave(channel(id));
    socket.data.roomId = null;
    if (room.ownerId === socket.id) {
      for (const user of room.users) {
        const member = io.sockets.sockets.get(user.id);
        if (!member || member.id === socket.id) continue;
        member.data.roomId = null;
        member.leave(channel(id));
        member.emit('room-deleted', id);
      }
      rooms.delete(id);
      io.to('lobby').emit('room-removed', id);
    } else {
      room.users = room.users.filter(user => user.id !== socket.id);
      io.to(channel(id)).emit('room-message', { type: 'system', text: socket.data.username + ' left the room', timestamp: Date.now() });
      io.to(channel(id)).emit('room-updated', details(room));
      publish(room);
    }
  }
  function join(socket, room, username) {
    leave(socket);
    socket.leave('lobby');
    socket.data.roomId = room.id;
    socket.data.username = username;
    socket.join(channel(room.id));
    room.users.push({ id: socket.id, username });
    socket.emit('joined-room', details(room));
    socket.to(channel(room.id)).emit('room-updated', details(room));
    io.to(channel(room.id)).emit('room-message', { type: 'system', text: username + ' joined the room', timestamp: Date.now() });
    publish(room);
  }
  io.on('connection', socket => {
    socket.data.requests = [];
    socket.data.messages = [];
    socket.data.sentIds = new Map();
    socket.data.packets = [];
    socket.data.lists = [];
    socket.data.typingEvents = [];
    const fail = (ack, error) => { if (typeof ack === 'function') ack({ error }); };
    function withinLimit(key, limit, duration) {
      const now = Date.now();
      const recent = socket.data[key].filter(time => now - time < duration);
      socket.data[key] = recent;
      if (recent.length >= limit) return false;
      recent.push(now);
      return true;
    }
    socket.use((_packet, next) => {
      if (withinLimit('packets', 240, 10000)) next();
      else socket.disconnect(true);
    });
    function lobby() {
      if (socket.data.roomId) return;
      socket.join('lobby');
      if (!withinLimit('lists', 10, 10000)) {
        if (!socket.data.listTimer) socket.data.listTimer = setTimeout(() => {
          socket.data.listTimer = null;
          if (socket.connected) lobby();
        }, Math.max(1, socket.data.lists[0] + 10000 - Date.now()));
        return;
      }
      socket.emit('rooms-list', [...rooms.values()].map(summary));
    }
    lobby();
    socket.on('list-rooms', lobby);
    socket.on('create-room', (data, ack) => {
      if (!withinLimit('requests', 15, 10000)) return fail(ack, 'Too many requests. Try again shortly.');
      const name = clean(data?.roomName, 2, 30);
      const owner = clean(data?.owner, 2, 20);
      const maxUsers = data?.maxUsers;
      if (!name || !owner) return fail(ack, 'Use 2–20 characters for your name and 2–30 for the room.');
      if (!Number.isInteger(maxUsers) || maxUsers < 2 || maxUsers > 100) return fail(ack, 'Room capacity must be between 2 and 100.');
      if (data.password !== undefined || data.isPrivate === false || data.version !== 1 || !validBytes(data.salt, 32) || !validBytes(data.verifier, 32)) return fail(ack, 'Refresh Open Chat to create a password-protected encrypted room.');
      if (rooms.size >= 101) return fail(ack, 'All 101 room slots are in use. Try again later.');
      const id = name.toLowerCase();
      if (rooms.has(id)) return fail(ack, 'That room name is already taken.');
      const room = { id, name, owner, ownerId: socket.id, maxUsers, salt: data.salt, verifier: data.verifier, users: [], typing: new Map() };
      rooms.set(id, room);
      join(socket, room, owner);
      if (typeof ack === 'function') ack({ ok: true });
    });
    socket.on('join-room', (data, ack) => {
      if (!withinLimit('requests', 15, 10000)) return fail(ack, 'Too many requests. Try again shortly.');
      const room = rooms.get(data?.roomId);
      const username = clean(data?.username, 2, 20);
      if (!room) return fail(ack, 'This room has closed.');
      if (socket.data.roomId === room.id) return fail(ack, 'You are already in this room.');
      if (!username) return fail(ack, 'Your name must be between 2 and 20 characters.');
      if (room.users.some(user => user.username.toLowerCase() === username.toLowerCase())) return fail(ack, 'That name is already in this room.');
      if (room.users.length >= room.maxUsers) return fail(ack, 'This room is full.');
      if (data.password !== undefined || !validBytes(data.verifier, 32) || !timingSafeEqual(Buffer.from(room.verifier, 'base64'), Buffer.from(data.verifier, 'base64'))) return fail(ack, 'That password is incorrect.');
      join(socket, room, username);
      if (typeof ack === 'function') ack({ ok: true });
    });
    socket.on('leave-room', ack => { leave(socket); lobby(); if (typeof ack === 'function') ack({ ok: true }); });
    socket.on('chat-message', (value, ack) => {
      if (!socket.data.roomId) return fail(ack, 'Join a room before sending messages.');
      if (value?.v !== 1 || value.text !== undefined || !validBytes(value.iv, 12) || !validBytes(value.ciphertext, 17, 6016)) return fail(ack, 'Only encrypted messages are accepted. Refresh and try again.');
      const clientId = value.clientId;
      if (typeof clientId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(clientId)) return fail(ack, 'Invalid message identifier.');
      if (clientId && socket.data.sentIds.get(clientId) === socket.data.roomId) {
        if (typeof ack === 'function') ack({ ok: true });
        return;
      }
      if (!withinLimit('messages', 60, 10000)) return fail(ack, "You're sending quickly. Wait a moment and try again.");
      if (clientId) {
        socket.data.sentIds.set(clientId, socket.data.roomId);
        if (socket.data.sentIds.size > 300) socket.data.sentIds.delete(socket.data.sentIds.keys().next().value);
      }
      io.to(channel(socket.data.roomId)).emit('room-message', { type: 'user', username: socket.data.username, senderId: socket.id, clientId, v: 1, iv: value.iv, ciphertext: value.ciphertext, timestamp: Date.now() });
      typing(socket, false);
      if (typeof ack === 'function') ack({ ok: true });
    });
    socket.on('typing', active => { if (typeof active === 'boolean' && (!active || withinLimit('typingEvents', 60, 10000))) typing(socket, active); });
    socket.on('disconnect', () => { clearTimeout(socket.data.listTimer); leave(socket); });
  });
  return { server, io };
}
if (require.main === module) {
  const { server } = createChatServer();
  const port = process.env.PORT || 4000;
  server.listen(port, '0.0.0.0', () => console.log('Open Chat listening on http://localhost:' + port));
}
module.exports = { createChatServer };
