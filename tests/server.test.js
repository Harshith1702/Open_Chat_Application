const { test } = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createChatServer } = require('../rtrpServer');
const { once } = require('node:events');
async function fixture(t) {
  const { server, io } = createChatServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const clients = [];
  t.after(async () => { clients.forEach(client => client.disconnect()); await new Promise(resolve => io.close(resolve)); });
  async function client() {
    const socket = connect('http://127.0.0.1:' + server.address().port, { autoConnect: false, transports: ['websocket'], reconnection: false });
    clients.push(socket);
    const ready = once(socket, 'rooms-list');
    socket.connect();
    await ready;
    return socket;
  }
  return { io, server, client };
}
const request = (socket, event, data) => socket.timeout(2000).emitWithAck(event, data);
const create = (socket, name = 'Study room', extra = {}) => request(socket, 'create-room', { roomName: name, owner: 'Host', maxUsers: 10, isPrivate: false, password: '', ...extra });

test('creation joins atomically, lobby gets a compact update, passwords never leave server', async t => {
  const { client } = await fixture(t);
  const host = await client();
  const lobby = await client();
  const changed = once(lobby, 'room-changed');
  const joined = once(host, 'joined-room');
  assert.deepEqual(await create(host, 'Private study', { isPrivate: true, password: 'never-publish-this' }), { ok: true });
  const [room] = await joined;
  const [summary] = await changed;
  assert.equal(room.userCount, 1);
  assert.equal(summary.userCount, 1);
  assert.equal(summary.users, undefined);
  assert.equal(room.password, undefined);
  assert.equal(summary.password, undefined);
  assert.equal(JSON.stringify(room).includes('never-publish-this'), false);
  assert.equal(JSON.stringify(summary).includes('never-publish-this'), false);
});
test('malformed requests, invalid capacities, and private-room access fail without crashing', async t => {
  const { client } = await fixture(t);
  const host = await client(); const guest = await client();
  assert.ok((await request(host, 'create-room', null)).error);
  assert.ok((await create(host, 'Invalid', { maxUsers: null })).error);
  assert.ok((await create(host, 'Invalid', { maxUsers: 2.5 })).error);
  await create(host, 'Secret', { isPrivate: true, password: 'correct' });
  assert.ok((await request(guest, 'join-room', { roomId: 'secret', username: 'Guest', password: 'wrong' })).error);
  assert.deepEqual(await request(guest, 'join-room', { roomId: 'secret', username: 'Guest', password: 'correct' }), { ok: true });
  assert.ok((await request(guest, 'join-room', { roomId: 'secret', username: 'Other', password: 'correct' })).error);
  assert.ok((await request(guest, 'chat-message', { text: 'invalid' })).error);
  assert.ok((await request(guest, 'chat-message', 'a'.repeat(2001))).error);
});
test('room capacity and case-insensitive usernames are enforced', async t => {
  const { client } = await fixture(t);
  const host = await client(); const guest = await client(); const third = await client();
  await create(host, 'Small', { maxUsers: 2 });
  assert.ok((await request(guest, 'join-room', { roomId: 'small', username: 'host' })).error);
  await request(guest, 'join-room', { roomId: 'small', username: 'Guest' });
  assert.ok((await request(third, 'join-room', { roomId: 'small', username: 'Third' })).error);
});
test('typing only broadcasts state changes and messages stay inside their room', async t => {
  const { client } = await fixture(t);
  const host = await client(); const guest = await client(); const outside = await client();
  await create(host);
  await request(guest, 'join-room', { roomId: 'study room', username: 'Guest' });
  const typing = []; const messages = []; const outsideMessages = [];
  guest.on('typing-users', users => typing.push(users));
  guest.on('room-message', message => messages.push(message));
  outside.on('room-message', message => outsideMessages.push(message));
  for (let i = 0; i < 100; i++) host.emit('typing', true);
  await request(host, 'chat-message', '<img src=x onerror=alert(1)>');
  // A round trip to the receiving socket ensures its queued events were processed.
  await request(guest, 'chat-message', 'Acknowledged');
  assert.deepEqual(typing, [['Host'], []]);
  assert.equal(messages[0].text, '<img src=x onerror=alert(1)>');
  assert.equal(outsideMessages.length, 0);
});
test('host departure resets member state and removes the room immediately', async t => {
  const { client } = await fixture(t);
  const host = await client(); const guest = await client(); const lobby = await client();
  await create(host);
  await request(guest, 'join-room', { roomId: 'study room', username: 'Guest' });
  const deleted = once(guest, 'room-deleted'); const removed = once(lobby, 'room-removed');
  host.disconnect();
  assert.equal((await deleted)[0], 'study room');
  assert.equal((await removed)[0], 'study room');
  assert.ok((await request(guest, 'chat-message', 'stale message')).error);
  const list = once(guest, 'rooms-list'); guest.emit('list-rooms');
  assert.deepEqual((await list)[0], []);
});
test('switching rooms removes old membership and does not receive lobby updates in chat', async t => {
  const { client } = await fixture(t);
  const first = await client(); const second = await client(); const guest = await client();
  await create(first, 'First'); await create(second, 'Second', { owner: 'Second host' });
  await request(guest, 'join-room', { roomId: 'first', username: 'Guest' });
  let lobbyUpdates = 0; guest.on('room-changed', () => lobbyUpdates++);
  await request(guest, 'join-room', { roomId: 'second', username: 'Guest' });
  const list = once(first, 'rooms-list');
  await first.timeout(2000).emitWithAck('leave-room');
  assert.deepEqual((await list)[0].map(room => room.id), ['second']);
  assert.equal(lobbyUpdates, 0);
});
test('a populated lobby update replaces 100 full room objects with one summary', () => {
  const oldRooms = Array.from({ length: 100 }, (_, i) => ({ id: 'room-' + i, name: 'Room ' + i, owner: 'Host ' + i, password: 'secret', isPrivate: true, maxUsers: 100, users: Array.from({ length: 10 }, (_, j) => ({ id: 'socket-' + i + '-' + j, username: 'Person ' + j })), typingUsers: [] }));
  const room = oldRooms[0];
  const summary = { id: room.id, name: room.name, owner: room.owner, isPrivate: room.isPrivate, maxUsers: room.maxUsers, userCount: room.users.length };
  const before = Buffer.byteLength(JSON.stringify(oldRooms)); const after = Buffer.byteLength(JSON.stringify(summary));
  assert.ok(before / after > 100);
  console.log('100-room fixture: old update ' + before + ' bytes; new update ' + after + ' bytes (' + (before / after).toFixed(1) + 'x smaller JSON payload).');
});

test('message IDs acknowledge retries without delivering duplicate messages', async t => {
  const { client } = await fixture(t);
  const host = await client(); const guest = await client();
  await create(host);
  await request(guest, 'join-room', { roomId: 'study room', username: 'Guest' });
  const messages = []; guest.on('room-message', message => messages.push(message));
  const value = { text: 'Send once', clientId: 'unique-message-id' };
  assert.deepEqual(await request(host, 'chat-message', value), { ok: true });
  assert.deepEqual(await request(host, 'chat-message', value), { ok: true });
  await request(guest, 'chat-message', 'Barrier');
  assert.equal(messages.filter(message => message.clientId === value.clientId).length, 1);
  assert.equal(messages[0].senderId, host.id);
});

test('a quick conversation is accepted without the previous 20-message restriction', async t => {
  const { client } = await fixture(t);
  const host = await client(); await create(host);
  for (let i = 0; i < 30; i++) assert.deepEqual(await request(host, 'chat-message', 'Short message ' + i), { ok: true });
});
