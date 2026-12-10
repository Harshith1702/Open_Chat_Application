const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { io: connect } = require('socket.io-client');
const { createChatServer } = require('../rtrpServer');
const RoomCrypto = require('../uiLayer/room-crypto');
const { once } = require('node:events');
const password = 'correct horse room test';
const request = (socket, event, data) => socket.timeout(3000).emitWithAck(event, data);
async function fixture(t, options) {
  const { server, io } = createChatServer(options);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const baseURL = 'http://127.0.0.1:' + server.address().port;
  const clients = []; const secrets = new Map(); const membership = new Map(); const wire = [];
  io.on('connection', socket => socket.onAny((event, data) => wire.push({ event, data })));
  t.after(async () => { clients.forEach(client => client.disconnect()); await new Promise(resolve => io.close(resolve)); });
  async function client() {
    const socket = connect(baseURL, { autoConnect: false, transports: ['websocket'], reconnection: false });
    clients.push(socket); const ready = once(socket, 'rooms-list'); socket.connect(); await ready; return socket;
  }
  async function create(socket, name = 'Study room', extra = {}) {
    const salt = RoomCrypto.createSalt(); const credentials = await RoomCrypto.derive(password, salt);
    const id = name.toLowerCase();
    const result = await request(socket, 'create-room', { roomName: name, owner: 'Host', maxUsers: 10, version: 1, salt, verifier: credentials.verifier, ...extra });
    if (result.ok) { secrets.set(id, credentials); membership.set(socket.id, id); }
    return result;
  }
  async function join(socket, id = 'study room', username = 'Guest', extra = {}) {
    const result = await request(socket, 'join-room', { roomId: id, username, verifier: secrets.get(id)?.verifier, ...extra });
    if (result.ok) membership.set(socket.id, id);
    return result;
  }
  async function envelope(socket, text = 'Hello', clientId = randomUUID()) {
    const id = membership.get(socket.id);
    return RoomCrypto.encrypt(secrets.get(id).key, text, id, socket.id, clientId);
  }
  async function send(socket, text = 'Hello') { return request(socket, 'chat-message', await envelope(socket, text)); }
  return { io, client, create, join, send, envelope, secrets, wire, baseURL };
}
test('creation joins atomically; discovery exposes salt but no password, key, or join verifier', async t => {
  const f = await fixture(t); const host = await f.client(); const lobby = await f.client();
  const changed = once(lobby, 'room-changed'); const joined = once(host, 'joined-room');
  assert.deepEqual(await f.create(host), { ok: true });
  const [room] = await joined; const [summary] = await changed;
  assert.equal(room.userCount, 1); assert.equal(summary.userCount, 1); assert.equal(summary.isPrivate, true);
  assert.equal(summary.encryption.version, 1); assert.equal(summary.users, undefined);
  for (const value of [room, summary]) {
    assert.equal(value.password, undefined); assert.equal(value.verifier, undefined); assert.equal(value.key, undefined);
    assert.equal(JSON.stringify(value).includes(password), false);
    assert.equal(JSON.stringify(value).includes(f.secrets.get('study room').verifier), false);
  }
});
test('malformed, public, and legacy plaintext requests fail closed', async t => {
  const f = await fixture(t); const host = await f.client();
  assert.ok((await request(host, 'create-room', null)).error);
  assert.ok((await f.create(host, 'Invalid', { maxUsers: null })).error);
  assert.ok((await f.create(host, 'Invalid', { maxUsers: 2.5 })).error);
  assert.ok((await f.create(host, 'Invalid', { isPrivate: false })).error);
  assert.ok((await f.create(host, 'Invalid', { password })).error);
  await f.create(host);
  assert.ok((await request(host, 'chat-message', 'Readable plaintext')).error);
  assert.ok((await request(host, 'chat-message', { text: 'Readable plaintext', clientId: randomUUID() })).error);
  assert.ok((await request(host, 'chat-message', { ...await f.envelope(host), iv: 'bad' })).error);
  assert.ok((await request(host, 'chat-message', { ...await f.envelope(host), clientId: '' })).error);
});
test('password verifier, capacity, and case-insensitive usernames are enforced', async t => {
  const f = await fixture(t); const host = await f.client(); const guest = await f.client(); const third = await f.client();
  await f.create(host, 'Small', { maxUsers: 2 });
  assert.ok((await f.join(guest, 'small', 'Guest', { verifier: RoomCrypto.createSalt() })).error);
  assert.ok((await f.join(guest, 'small', 'Guest', { password })).error);
  assert.ok((await f.join(guest, 'small', 'host')).error);
  assert.deepEqual(await f.join(guest, 'small'), { ok: true });
  assert.ok((await f.join(guest, 'small', 'Another')).error);
  assert.ok((await f.join(third, 'small', 'Third')).error);
});
test('wire data contains ciphertext only, members can decrypt, and outsiders receive nothing', async t => {
  const f = await fixture(t); const host = await f.client(); const guest = await f.client(); const outside = await f.client(); const otherRoom = await f.client();
  await f.create(host); await f.join(guest); await f.create(otherRoom, 'Unrelated room');
  const outsideMessages = []; outside.on('room-message', m => outsideMessages.push(m)); otherRoom.on('room-message', m => outsideMessages.push(m));
  const typing = []; guest.on('typing-users', users => typing.push(users));
  for (let i = 0; i < 100; i++) host.emit('typing', true);
  const received = once(guest, 'room-message'); const text = '<img src=x onerror=alert(1)> private content';
  assert.deepEqual(await f.send(host, text), { ok: true });
  const [message] = await received;
  assert.equal(message.text, undefined); assert.equal(message.v, 1);
  assert.equal(await RoomCrypto.decrypt(f.secrets.get('study room').key, message, 'study room'), text);
  await f.send(guest, 'Barrier');
  assert.deepEqual(typing, [['Host'], []]); assert.equal(outsideMessages.length, 0);
  assert.equal(JSON.stringify(f.wire).includes(text), false); assert.equal(JSON.stringify(f.wire).includes(password), false);
  assert.ok((await request(outside, 'chat-message', { ...await f.envelope(host), roomId: 'study room' })).error);
});
test('late joiners receive no message history', async t => {
  const f = await fixture(t); const host = await f.client(); const guest = await f.client();
  await f.create(host); await f.send(host, 'This must not be replayed');
  const messages = []; guest.on('room-message', m => messages.push(m));
  await f.join(guest); await f.send(guest, 'Barrier');
  assert.equal(messages.filter(m => m.type === 'user').length, 1);
  assert.equal(await RoomCrypto.decrypt(f.secrets.get('study room').key, messages.find(m => m.type === 'user'), 'study room'), 'Barrier');
});
test('host departure revokes active membership and removes the room', async t => {
  const f = await fixture(t); const host = await f.client(); const guest = await f.client(); const lobby = await f.client();
  await f.create(host); await f.join(guest);
  const deleted = once(guest, 'room-deleted'); const removed = once(lobby, 'room-removed'); host.disconnect();
  assert.equal((await deleted)[0], 'study room'); assert.equal((await removed)[0], 'study room');
  assert.ok((await f.send(guest, 'Stale message')).error);
  const list = once(guest, 'rooms-list'); guest.emit('list-rooms'); assert.deepEqual((await list)[0], []);
});
test('switching rooms removes old membership; chat members get no lobby updates', async t => {
  const f = await fixture(t); const first = await f.client(); const second = await f.client(); const guest = await f.client();
  await f.create(first, 'First'); await f.create(second, 'Second', { owner: 'Second host' });
  await f.join(guest, 'first'); let updates = 0; guest.on('room-changed', () => updates++);
  await f.join(guest, 'second'); const list = once(first, 'rooms-list'); await first.timeout(3000).emitWithAck('leave-room');
  assert.deepEqual((await list)[0].map(room => room.id), ['second']); assert.equal(updates, 0);
});
test('retrying encrypted messages does not deliver duplicates', async t => {
  const f = await fixture(t); const host = await f.client(); const guest = await f.client(); await f.create(host); await f.join(guest);
  const messages = []; guest.on('room-message', m => messages.push(m)); const envelope = await f.envelope(host, 'Send once');
  assert.deepEqual(await request(host, 'chat-message', envelope), { ok: true });
  assert.deepEqual(await request(host, 'chat-message', envelope), { ok: true }); await f.send(guest, 'Barrier');
  assert.equal(messages.filter(m => m.clientId === envelope.clientId).length, 1);
});
test('quick encrypted conversations remain accepted', async t => {
  const f = await fixture(t); const host = await f.client(); await f.create(host);
  for (let i = 0; i < 30; i++) assert.deepEqual(await f.send(host, 'Short message ' + i), { ok: true });
});
test('HTML cannot be cached as a restorable session', async t => {
  const f = await fixture(t); const response = await fetch(f.baseURL);
  assert.equal(response.headers.get('cache-control'), 'no-store'); assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
});
test('Web Crypto authenticates message data and uses non-exportable room keys', async () => {
  const salt = RoomCrypto.createSalt(); const a = await RoomCrypto.derive(password, salt); const b = await RoomCrypto.derive(password, salt);
  const wrong = await RoomCrypto.derive('a different strong password', salt);
  assert.equal(a.verifier, b.verifier); assert.equal(a.key.extractable, false);
  const payload = await RoomCrypto.encrypt(a.key, 'Private message', 'room', 'sender', 'id');
  const message = { ...payload, senderId: 'sender' };
  assert.equal(await RoomCrypto.decrypt(b.key, message, 'room'), 'Private message');
  await assert.rejects(() => RoomCrypto.decrypt(wrong.key, message, 'room'));
  await assert.rejects(() => RoomCrypto.decrypt(b.key, message, 'other room'));
  await assert.rejects(() => RoomCrypto.decrypt(b.key, { ...message, senderId: 'impostor' }, 'room'));
  await assert.rejects(() => RoomCrypto.decrypt(b.key, { ...message, clientId: 'changed' }, 'room'));
  const bytes = Buffer.from(message.ciphertext, 'base64'); bytes[0] ^= 1;
  await assert.rejects(() => RoomCrypto.decrypt(b.key, { ...message, ciphertext: bytes.toString('base64') }, 'room'));
  await assert.rejects(() => RoomCrypto.derive('short', salt));
});

test('unrelated and opaque browser origins cannot connect through either transport', async t => {
  const f = await fixture(t);
  for (const origin of ['https://untrusted.example', 'null', f.baseURL + '/fake-path']) {
    const socket = connect(f.baseURL, { autoConnect: false, transports: ['websocket'], extraHeaders: { Origin: origin }, reconnection: false, timeout: 2000 });
    const denied = once(socket, 'connect_error'); socket.connect(); await denied; socket.disconnect();
    const response = await fetch(f.baseURL + '/socket.io/?EIO=4&transport=polling', { headers: { Origin: origin } });
    assert.equal(response.status, 403);
  }
  const sameOrigin = connect(f.baseURL, { autoConnect: false, transports: ['websocket'], extraHeaders: { Origin: f.baseURL }, reconnection: false });
  const accepted = once(sameOrigin, 'connect'); sameOrigin.connect(); await accepted; sameOrigin.disconnect();
});

test('static routing and response policies do not expose server files or saved sessions', async t => {
  const f = await fixture(t);
  const response = await fetch(f.baseURL);
  const csp = response.headers.get('content-security-policy');
  assert.ok(csp.includes("script-src 'self'")); assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.ok(!csp.includes('unsafe-inline')); assert.ok(!csp.includes('unsafe-eval'));
  assert.equal(response.headers.get('x-powered-by'), null);
  for (const path of ['/.env', '/.git/config', '/rtrpServer.js', '/package.json', '/SECURITY.md', '/docs/report.docx', '/..%2FrtrpServer.js']) {
    const hidden = await fetch(f.baseURL + path); assert.ok([400, 403, 404].includes(hidden.status), path + ' unexpectedly exposed');
  }
  const handshake = await fetch(f.baseURL + '/socket.io/?EIO=4&transport=polling');
  assert.equal(handshake.headers.get('cache-control'), 'no-store');
});

test('listing and event floods are bounded without breaking another connection', async t => {
  const f = await fixture(t); const flood = await f.client(); const healthy = await f.client();
  let lists = 0; flood.on('rooms-list', () => lists++);
  for (let i = 0; i < 30; i++) flood.emit('list-rooms');
  await f.create(flood, 'Flood fixture'); assert.ok(lists <= 9);
  const disconnected = once(flood, 'disconnect');
  for (let i = 0; i < 300; i++) flood.emit('unknown-event', i);
  await disconnected;
  assert.deepEqual(await f.create(healthy, 'Healthy room'), { ok: true });
  assert.deepEqual(await f.send(healthy, 'Still working'), { ok: true });
});

test('malformed and oversized socket payloads cannot crash or bypass the relay', async t => {
  const f = await fixture(t); const host = await f.client(); const healthy = await f.client(); await f.create(host);
  for (const value of [null, [], {}, 0, true, 'plain', { v: 1 }, { v: 1, iv: {}, ciphertext: [] }, { v: 1, clientId: '__proto__', iv: '!!!!', ciphertext: 'bad' }]) {
    assert.ok((await request(host, 'chat-message', value)).error);
  }
  const gone = once(host, 'disconnect'); host.emit('chat-message', 'x'.repeat(20000)); await gone;
  assert.deepEqual(await f.create(healthy, 'Surviving room'), { ok: true });
  assert.deepEqual(await f.send(healthy, 'Server survived'), { ok: true });
});

test('the configured public deployment origin works behind a reverse proxy', async t => {
  assert.throws(() => createChatServer({ externalUrl: 'javascript:alert(1)' }));
  const publicOrigin = 'https://deployment.example';
  const f = await fixture(t, { externalUrl: publicOrigin });
  const socket = connect(f.baseURL, { autoConnect: false, transports: ['websocket'], extraHeaders: { Origin: publicOrigin, Host: 'internal-proxy:10000' }, reconnection: false, timeout: 2000 });
  const ready = once(socket, 'connect'); socket.connect(); await ready; socket.disconnect();
  const response = await fetch(f.baseURL);
  assert.ok(response.headers.get('content-security-policy').includes('wss://deployment.example'));
});

test('rate-limited snapshots do not strand a returning user outside lobby updates', async t => {
  const f = await fixture(t); const host = await f.client(); const guest = await f.client(); const newcomer = await f.client();
  await f.create(host);
  for (let i = 0; i < 30; i++) guest.emit('list-rooms');
  await f.join(guest); await guest.timeout(3000).emitWithAck('leave-room');
  const serverSocket = f.io.sockets.sockets.get(guest.id);
  assert.ok(serverSocket.rooms.has('lobby')); assert.ok(serverSocket.data.listTimer);
  const changed = once(guest, 'room-changed'); await f.create(newcomer, 'New lobby room');
  assert.equal((await changed)[0].id, 'new lobby room');
});
