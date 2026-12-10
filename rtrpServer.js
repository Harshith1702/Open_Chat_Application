const express = require('express');
const http = require('node:http');
const path = require('node:path');
const { Server } = require('socket.io');

function createChatServer() {
  const app = express();
  app.disable('x-powered-by');
  const server = http.createServer(app);
  const rooms = new Map();
  const origin = (process.env.ALLOWED_ORIGINS || 'http://localhost:4000').split(',').map(s => s.trim());
  const io = new Server(server, { maxHttpBufferSize: 16 * 1024, cors: { origin } });
  app.use(express.static(path.join(__dirname, 'uiLayer'), {
    maxAge: '1h', setHeaders(res, file) { if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache'); }
  }));
  app.get('/', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(__dirname, 'uiLayer/homeView.html'));
  });
  const channel = id => 'room:' + id;
  const summary = room => ({ id: room.id, name: room.name, owner: room.owner, isPrivate: room.isPrivate, maxUsers: room.maxUsers, userCount: room.users.length });
  const details = room => ({ ...summary(room), users: room.users });
  const publish = room => io.to('lobby').emit('room-changed', summary(room));
  const clean = (value, min, max) => typeof value === 'string' && value.trim().length >= min && value.trim().length <= max ? value.trim() : null;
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
    const fail = (ack, error) => { if (typeof ack === 'function') ack({ error }); };
    function withinLimit(key, limit, duration) {
      const now = Date.now();
      const recent = socket.data[key].filter(time => now - time < duration);
      socket.data[key] = recent;
      if (recent.length >= limit) return false;
      recent.push(now);
      return true;
    }
    function lobby() {
      if (socket.data.roomId) return;
      socket.join('lobby');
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
      if (typeof data.isPrivate !== 'boolean') return fail(ack, 'Choose a valid room type.');
      if (data.isPrivate && (typeof data.password !== 'string' || !data.password.trim() || data.password.length > 128)) return fail(ack, 'Enter a password of up to 128 characters.');
      if (rooms.size >= 101) return fail(ack, 'All 101 room slots are in use. Try again later.');
      const id = name.toLowerCase();
      if (rooms.has(id)) return fail(ack, 'That room name is already taken.');
      const room = { id, name, owner, ownerId: socket.id, maxUsers, isPrivate: data.isPrivate, password: data.isPrivate ? data.password : '', users: [], typing: new Map() };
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
      if (room.isPrivate && room.password !== data.password) return fail(ack, 'That password is incorrect.');
      join(socket, room, username);
      if (typeof ack === 'function') ack({ ok: true });
    });
    socket.on('leave-room', ack => { leave(socket); lobby(); if (typeof ack === 'function') ack({ ok: true }); });
    socket.on('chat-message', (value, ack) => {
      const text = clean(typeof value === 'string' ? value : value?.text, 1, 2000);
      const clientId = typeof value === 'object' && value !== null ? value.clientId : undefined;
      if (!socket.data.roomId || !text) return fail(ack, 'Enter a message of up to 2,000 characters.');
      if (typeof value !== 'string' && (typeof clientId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(clientId))) return fail(ack, 'Invalid message identifier.');
      if (clientId && socket.data.sentIds.get(clientId) === socket.data.roomId) {
        if (typeof ack === 'function') ack({ ok: true });
        return;
      }
      if (!withinLimit('messages', 60, 10000)) return fail(ack, "You're sending quickly. Wait a moment and try again.");
      if (clientId) {
        socket.data.sentIds.set(clientId, socket.data.roomId);
        if (socket.data.sentIds.size > 300) socket.data.sentIds.delete(socket.data.sentIds.keys().next().value);
      }
      io.to(channel(socket.data.roomId)).emit('room-message', { type: 'user', username: socket.data.username, senderId: socket.id, clientId, text, timestamp: Date.now() });
      typing(socket, false);
      if (typeof ack === 'function') ack({ ok: true });
    });
    socket.on('typing', active => { if (typeof active === 'boolean') typing(socket, active); });
    socket.on('disconnect', () => leave(socket));
  });
  return { server, io };
}
if (require.main === module) {
  const { server } = createChatServer();
  const port = process.env.PORT || 4000;
  server.listen(port, '0.0.0.0', () => console.log('Open Chat listening on http://localhost:' + port));
}
module.exports = { createChatServer };
