(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const socket = io();
  const rooms = new Map();
  const cards = new Map();
  const lobby = $('lobby-view');
  const chatView = $('chat-view');
  const chat = $('chat-box');
  const scroller = chat.parentElement;
  const input = $('message-input');
  const createDialog = $('createRoomModal');
  const joinDialog = $('joinRoomModal');
  const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
  let currentRoom = null;
  let username = '';
  let selectedRoom = null;
  let typing = false;
  let typingTimer;
  let noticeTimer;
  let pendingFrame = 0;
  let messageQueue = [];
  let joinedSinceConnect = false;
  const outgoing = new Map();
  let roomKey = null;
  let pendingKey = null;
  let sessionVersion = 0;
  let incomingChain = Promise.resolve();
  let accessAttempt = 0;
  let accessBusy = false;
  let displayVersion = 0;
  let confirmCallback = null;

  function notify(text) {
    clearTimeout(noticeTimer);
    $('notice').textContent = text;
    $('notice').hidden = false;
    noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 6000);
  }
  function setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('theme', theme); }
    catch (error) { console.warn('Theme preference stays in this tab because browser storage is unavailable.', error); }
    document.querySelectorAll('.js-theme-toggle').forEach(button => {
      const label = 'Switch to ' + (theme === 'dark' ? 'light' : 'dark') + ' mode';
      button.setAttribute('aria-label', label);
      button.title = label;
      button.querySelector('use').setAttribute('href', theme === 'dark' ? '#i-sun' : '#i-moon');
    });
  }
  setTheme(document.documentElement.dataset.theme);
  document.querySelectorAll('.js-theme-toggle').forEach(button => button.addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')));
  window.addEventListener('storage', event => { if (event.key === 'theme' && ['light', 'dark'].includes(event.newValue)) setTheme(event.newValue); });
  document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
  document.querySelectorAll('dialog').forEach(dialog => {
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
    dialog.addEventListener('close', () => { const error = dialog.querySelector('.form-error'); if (error) error.textContent = ''; });
  });
  function request(event, data) {
    return new Promise((resolve, reject) => {
      if (!socket.connected) return reject(new Error('Connection lost. Please wait for reconnection.'));
      socket.timeout(5000).emit(event, data, (error, result) => {
        if (error) reject(Object.assign(new Error('No response yet. Check your connection and try again.'), { code: 'REQUEST_TIMEOUT' }));
        else if (result?.error) reject(new Error(result.error));
        else resolve(result);
      });
    });
  }
  function make(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', '#i-' + name);
    svg.append(use);
    return svg;
  }
  function upsertCard(room) {
    let card = cards.get(room.id);
    if (!card) {
      card = make('button', 'room-card');
      card.type = 'button';
      card.dataset.roomId = room.id;
      const header = make('span', 'room-card-header');
      const title = make('span');
      title.append(make('span', 'room-name'), make('span', 'room-owner'));
      header.append(title, make('span', 'room-privacy'));
      const stats = make('span', 'room-stats');
      const count = make('span', 'room-stat');
      count.append(icon('users'), make('span', 'room-count'));
      stats.append(count, make('span', 'room-availability'));
      card.append(header, stats);
      cards.set(room.id, card);
      $('roomsList').append(card);
    }
    const full = room.userCount >= room.maxUsers;
    card.disabled = full || !socket.connected;
    card.querySelector('.room-name').textContent = room.name;
    card.querySelector('.room-owner').textContent = 'Hosted by ' + room.owner;
    const privacy = card.querySelector('.room-privacy');
    privacy.replaceChildren();
    if (room.isPrivate) privacy.append(icon('lock'));
    privacy.append(document.createTextNode(room.isPrivate ? 'Private' : 'Public'));
    card.querySelector('.room-count').textContent = room.userCount + ' / ' + room.maxUsers + ' people';
    card.querySelector('.room-availability').textContent = full ? 'Full' : 'Join room →';
    card.setAttribute('aria-label', (full ? 'Full room: ' : 'Join room: ') + room.name);
    return card;
  }
  function filterRooms() {
    const query = $('searchRooms').value.trim().toLowerCase();
    let visible = 0;
    for (const [id, card] of cards) {
      card.hidden = !rooms.get(id).name.toLowerCase().includes(query);
      if (!card.hidden) visible++;
    }
    $('roomCount').textContent = visible + (visible === 1 ? ' room' : ' rooms');
    $('roomsEmpty').hidden = visible > 0;
    $('emptyTitle').textContent = !socket.connected ? 'Reconnecting…' : query ? 'No matching rooms' : 'No rooms yet';
    $('emptyText').textContent = !socket.connected ? 'Waiting for a connection to Open Chat.' : query ? 'Try a different room name.' : 'Create a room to start chatting.';
    $('emptyCreateBtn').hidden = !socket.connected || !!query;
  }
  $('searchRooms').addEventListener('input', filterRooms);
  $('roomsList').addEventListener('click', event => {
    const card = event.target.closest('.room-card');
    if (!card || card.disabled) return;
    if (accessBusy) { notify('The previous room request is still finishing. Please try again shortly.'); return; }
    selectedRoom = rooms.get(card.dataset.roomId);
    if (!selectedRoom) return;
    accessAttempt++;
    $('joinForm').reset();
    $('joinUsername').value = username;
    $('joinDescription').textContent = selectedRoom.name;
    $('joinPasswordGroup').hidden = false;
    $('joinPassword').required = true;
    joinDialog.showModal();
    $('joinUsername').focus();
  });
  function openCreate() {
    if (accessBusy) { notify('The previous room request is still finishing. Please try again shortly.'); return; }
    accessAttempt++;
    $('createForm').reset();
    $('createUsername').value = username;
    createDialog.showModal();
    $('createUsername').focus();
  }
  $('createRoomBtn').addEventListener('click', openCreate);
  $('emptyCreateBtn').addEventListener('click', openCreate);
  async function submitRoom(event, action) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('.form-submit');
    if (button.disabled || accessBusy) return;
    accessBusy = true;
    $('createRoomBtn').disabled = true;
    const label = button.textContent;
    button.disabled = true;
    button.textContent = 'Unlocking…';
    form.querySelector('.form-error').textContent = '';
    try { await action(); }
    catch (error) {
      if (!currentRoom) {
        pendingKey = null;
        if (error.code === 'REQUEST_TIMEOUT') { socket.disconnect(); socket.connect(); notify('The room request expired. Reconnect and try again.'); }
      }
      form.querySelector('.form-error').textContent = error.message;
    }
    finally { accessBusy = false; button.disabled = false; button.textContent = label; $('createRoomBtn').disabled = !socket.connected; }
  }
  $('createForm').addEventListener('submit', event => submitRoom(event, async () => {
    const attempt = accessAttempt;
    username = $('createUsername').value.trim();
    const salt = RoomCrypto.createSalt();
    const credentials = await RoomCrypto.derive($('roomPassword').value, salt);
    if (!createDialog.open || attempt !== accessAttempt) return;
    $('roomPassword').value = '';
    pendingKey = credentials.key;
    await request('create-room', { roomName: $('newRoomName').value.trim(), owner: username, maxUsers: Number($('maxUsers').value), version: 1, salt, verifier: credentials.verifier });
  }));
  $('joinForm').addEventListener('submit', event => submitRoom(event, async () => {
    const attempt = accessAttempt;
    const target = selectedRoom;
    username = $('joinUsername').value.trim();
    if (target?.encryption?.version !== 1) throw new Error('This room uses an outdated version. Ask the host to create a new room.');
    const credentials = await RoomCrypto.derive($('joinPassword').value, target.encryption.salt);
    if (!joinDialog.open || attempt !== accessAttempt) return;
    $('joinPassword').value = '';
    pendingKey = credentials.key;
    await request('join-room', { roomId: target.id, username, verifier: credentials.verifier });
  }));
  for (const dialog of [createDialog, joinDialog]) dialog.addEventListener('close', () => {
    $('roomPassword').value = '';
    $('joinPassword').value = '';
    if (!currentRoom) { accessAttempt++; pendingKey = null; }
  });
  function stopTyping() {
    clearTimeout(typingTimer);
    if (typing && socket.connected) socket.emit('typing', false);
    typing = false;
  }
  input.addEventListener('input', () => {
    if (input.value.trim() && !typing && socket.connected && currentRoom) { socket.emit('typing', true); typing = true; }
    if (!input.value.trim()) stopTyping();
    clearTimeout(typingTimer);
    typingTimer = setTimeout(stopTyping, 1200);
    $('send-btn').disabled = !socket.connected || !input.value.trim();
  });
  input.addEventListener('blur', stopTyping);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopTyping(); });
  function setDelivery(clientId, state, error) {
    const entry = outgoing.get(clientId);
    if (!entry || entry.state === 'sent') return;
    entry.state = state;
    if (state === 'sent') entry.message.text = '';
    const status = entry.element?.querySelector('.message-delivery');
    if (!status) return;
    status.replaceChildren();
    entry.element.classList.toggle('message-failed', state === 'failed');
    if (state === 'pending') status.textContent = 'Sending…';
    if (state === 'failed') {
      status.append(document.createTextNode('Not sent. '));
      const retry = make('button', 'retry-message', 'Retry');
      retry.type = 'button';
      retry.addEventListener('click', () => deliver(entry.message));
      status.append(retry);
      status.title = error || 'Check your connection and retry.';
    }
  }
  async function deliver(message) {
    const entry = outgoing.get(message.clientId);
    if (!entry || entry.state === 'sent' || entry.inFlight) return;
    entry.inFlight = true;
    setDelivery(message.clientId, 'pending');
    try {
      if (!roomKey || message.roomId !== currentRoom?.id || message.sessionVersion !== sessionVersion) throw new Error('This room session has ended.');
      const key = roomKey;
      if (!entry.envelope) entry.envelope = await RoomCrypto.encrypt(key, message.text, message.roomId, message.senderId, message.clientId);
      if (key !== roomKey || message.sessionVersion !== sessionVersion) return;
      await request('chat-message', entry.envelope);
      setDelivery(message.clientId, 'sent');
    } catch (error) {
      setDelivery(message.clientId, 'failed', error.message);
    } finally { entry.inFlight = false; }
  }
  $('messageForm').addEventListener('submit', event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || !currentRoom || !roomKey) return;
    if (!socket.connected) { notify('Connection lost. Please wait for reconnection.'); return; }
    const clientId = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    const message = { type: 'user', username, text, clientId, senderId: socket.id, timestamp: Date.now(), roomId: currentRoom.id, sessionVersion };
    outgoing.set(message.clientId, { message, state: 'pending', inFlight: false });
    input.value = '';
    $('send-btn').disabled = true;
    stopTyping();
    cancelAnimationFrame(pendingFrame);
    messageQueue.push(message);
    flushMessages();
    input.focus();
    deliver(message);
  });
  $('emojiBtn').addEventListener('click', () => {
    input.setRangeText('😀', input.selectionStart, input.selectionEnd, 'end');
    input.dispatchEvent(new Event('input'));
    input.focus();
  });
  function resetMessages() {
    displayVersion++;
    cancelAnimationFrame(pendingFrame);
    pendingFrame = 0;
    messageQueue = [];
    for (const entry of outgoing.values()) { entry.message.text = ''; entry.envelope = null; }
    outgoing.clear();
    chat.replaceChildren();
    $('newMessages').hidden = true;
    $('typingIndicator').textContent = '';
  }
  function showLobby() {
    stopTyping();
    sessionVersion++;
    accessAttempt++;
    roomKey = null;
    pendingKey = null;
    incomingChain = Promise.resolve();
    input.value = '';
    $('roomPassword').value = '';
    $('joinPassword').value = '';
    currentRoom = null;
    selectedRoom = null;
    $('roomInfo').replaceChildren();
    $('roomTitle').textContent = '';
    $('roomSubtitle').textContent = '';
    resetMessages();
    document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
    chatView.hidden = true;
    lobby.hidden = false;
    if (socket.connected) socket.emit('list-rooms');
    $('createRoomBtn').focus();
  }
  function confirmAction(title, description, label, callback) {
    $('confirmTitle').textContent = title;
    $('confirmDescription').textContent = description;
    $('confirmAction').textContent = label;
    confirmCallback = callback;
    $('confirmDialog').showModal();
  }
  $('confirmDialog').addEventListener('close', () => {
    const callback = confirmCallback;
    confirmCallback = null;
    if ($('confirmDialog').returnValue === 'confirm') callback?.();
    $('confirmDialog').returnValue = '';
  });
  $('leaveRoomBtn').addEventListener('click', () => {
    const owner = currentRoom?.owner === username;
    confirmAction(owner ? 'Close this room?' : 'Leave this room?', owner ? 'You are the host. This will end the conversation for everyone.' : 'Your messages on this screen will be cleared.', owner ? 'Close room' : 'Leave room', async () => {
      if (!socket.connected) { showLobby(); return; }
      const exited = new Promise((resolve, reject) => socket.timeout(5000).emit('leave-room', error => error ? reject(new Error('The room exit could not be confirmed.')) : resolve()));
      showLobby();
      const exitVersion = sessionVersion;
      try {
        await exited;
      } catch (error) {
        if (sessionVersion === exitVersion) { socket.disconnect(); socket.connect(); notify(error.message + ' Connection reset.'); }
      }
    });
  });
  $('clearChatBtn').addEventListener('click', () => confirmAction('Clear your messages?', 'This only clears messages on this device. Other people keep their messages.', 'Clear messages', () => { resetMessages(); notify('Messages cleared on this device.'); }));
  function updateRoom(room) {
    currentRoom = room;
    $('roomTitle').textContent = room.name;
    $('roomSubtitle').textContent = room.userCount + ' / ' + room.maxUsers + ' people · Encrypted room';
    const content = document.createDocumentFragment();
    for (const [label, value] of [['Host', room.owner], ['Access', 'Password required'], ['Messages', 'Encrypted in your browser'], ['Capacity', room.userCount + ' / ' + room.maxUsers]]) {
      const row = make('p'); row.append(make('span', 'muted', label), make('span', '', value)); content.append(row);
    }
    content.append(make('h3', '', 'People in this room'));
    const list = make('ul');
    for (const user of room.users) list.append(make('li', '', user.username + (user.username === room.owner ? ' · Host' : '')));
    content.append(list);
    $('roomInfo').replaceChildren(content);
  }
  $('infoBtn').addEventListener('click', () => {
    const panel = $('infoPanel');
    if (panel.open) panel.close();
    else if (matchMedia('(max-width: 768px)').matches) panel.showModal();
    else panel.show();
  });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && $('infoPanel').open) $('infoPanel').close(); });
  const scrollBottom = () => { scroller.scrollTop = scroller.scrollHeight; $('newMessages').hidden = true; };
  $('newMessages').addEventListener('click', scrollBottom);
  scroller.addEventListener('scroll', () => { if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80) $('newMessages').hidden = true; }, { passive: true });
  function flushMessages() {
    pendingFrame = 0;
    const nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
    const ownMessage = messageQueue.some(msg => msg.type === 'user' && msg.username === username);
    const fragment = document.createDocumentFragment();
    for (const msg of messageQueue.slice(-300)) {
      let element;
      if (msg.type === 'system') element = make('p', 'system', msg.text + ' · ' + timeFormat.format(new Date(msg.timestamp)));
      else {
        element = make('div', 'message' + (msg.username === username ? ' my' : ''));
        const meta = make('div', 'message-meta');
        meta.append(make('span', '', msg.username === username ? 'You' : msg.username), make('span', 'message-time', timeFormat.format(new Date(msg.timestamp))));
        element.append(meta, make('div', '', msg.text));
        const entry = outgoing.get(msg.clientId);
        if (entry) {
          element.dataset.clientId = msg.clientId;
          entry.element = element;
          element.append(make('span', 'message-delivery', 'Sending…'));
        }
      }
      fragment.append(element);
    }
    messageQueue = [];
    const trimmed = Math.max(0, chat.childElementCount + fragment.childElementCount - 300);
    const anchor = chat.children[trimmed];
    const anchorTop = anchor?.getBoundingClientRect().top;
    chat.append(fragment);
    while (chat.childElementCount > 300) {
      outgoing.delete(chat.firstElementChild.dataset.clientId);
      chat.firstElementChild.remove();
    }
    if (nearBottom || ownMessage) scrollBottom();
    else {
      if (anchor?.isConnected) scroller.scrollTop += anchor.getBoundingClientRect().top - anchorTop;
      $('newMessages').hidden = false;
    }
  }
  function queueIncoming(msg) {
    messageQueue.push(msg);
    if (messageQueue.length > 300) messageQueue.shift();
    if (!pendingFrame) pendingFrame = requestAnimationFrame(flushMessages);
  }
  socket.on('room-message', msg => {
    if (!currentRoom) return;
    if (msg.type === 'system') { queueIncoming(msg); return; }
    if (msg.senderId === socket.id) {
      setDelivery(msg.clientId, 'sent');
      return;
    }
    const version = sessionVersion;
    const display = displayVersion;
    const key = roomKey;
    const id = currentRoom.id;
    incomingChain = incomingChain.then(async () => {
      if (version !== sessionVersion || display !== displayVersion || !key) return;
      const text = await RoomCrypto.decrypt(key, msg, id);
      if (version === sessionVersion && display === displayVersion && key === roomKey) queueIncoming({ ...msg, text });
    }).catch(() => { if (version === sessionVersion && display === displayVersion) notify('A message could not be verified and was not shown.'); });
  });
  socket.on('rooms-list', list => {
    const incoming = new Set(list.map(room => room.id));
    for (const [id, card] of cards) if (!incoming.has(id)) { card.remove(); cards.delete(id); rooms.delete(id); }
    for (const room of list) { rooms.set(room.id, room); upsertCard(room); }
    filterRooms();
  });
  socket.on('room-changed', room => { rooms.set(room.id, room); upsertCard(room); filterRooms(); });
  socket.on('room-removed', id => { cards.get(id)?.remove(); cards.delete(id); rooms.delete(id); filterRooms(); });
  socket.on('joined-room', room => {
    if (!pendingKey || (!createDialog.open && !joinDialog.open)) {
      socket.emit('leave-room');
      showLobby();
      notify('The room could not be unlocked. Please join again.');
      return;
    }
    roomKey = pendingKey;
    pendingKey = null;
    sessionVersion++;
    incomingChain = Promise.resolve();
    joinedSinceConnect = true;
    resetMessages();
    updateRoom(room);
    createDialog.close(); joinDialog.close();
    $('roomPassword').value = ''; $('joinPassword').value = '';
    lobby.hidden = true; chatView.hidden = false;
    input.disabled = false;
    input.value = '';
    input.focus();
  });
  socket.on('room-updated', room => { if (room.id === currentRoom?.id) updateRoom(room); });
  socket.on('typing-users', users => {
    const others = users.filter(user => user !== username);
    $('typingIndicator').textContent = others.length === 1 ? others[0] + ' is typing…' : others.length ? others.length + ' people are typing…' : '';
  });
  socket.on('room-deleted', id => { if (currentRoom?.id === id) { showLobby(); notify('The host left and closed this room.'); } });
  function connectionState(connected) {
    document.querySelectorAll('.connection-status').forEach(status => { status.textContent = connected ? 'Connected' : 'Reconnecting…'; status.classList.toggle('connected', connected); });
    $('createRoomBtn').disabled = !connected || accessBusy;
    input.disabled = !connected || !currentRoom || !roomKey;
    $('send-btn').disabled = !connected || !input.value.trim();
    for (const [id, card] of cards) card.disabled = !connected || rooms.get(id).userCount >= rooms.get(id).maxUsers;
    filterRooms();
  }
  socket.on('connect', () => {
    if (joinedSinceConnect) { showLobby(); notify('Reconnected. Join a room to continue; messages are not saved.'); }
    joinedSinceConnect = false;
    connectionState(true);
  });
  socket.on('disconnect', () => { showLobby(); connectionState(false); notify('Connection lost. This room session was cleared. Reconnecting…'); });
  socket.on('connect_error', () => connectionState(false));
  window.addEventListener('pagehide', () => { showLobby(); socket.disconnect(); username = ''; });
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
})();
