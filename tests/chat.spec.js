const { test, expect } = require('@playwright/test');
const { io } = require('socket.io-client');
const RoomCrypto = require('../uiLayer/room-crypto');
const { randomUUID } = require('node:crypto');
const testPassword = 'correct horse room test';
async function probeSocket(page) {
  await page.route('**/socket.io/socket.io.js', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `;const realIO = io;
      window.io = (...args) => {
        const socket = realIO(...args); window.__chatSocket = socket;
        window.__wirePackets = [];
        const originalOn = socket.on;
        socket.on = function(event, handler) {
          if (event === 'joined-room') return originalOn.call(this, event, room => {
            if (window.__delayAccess) setTimeout(() => { handler(room); window.__accessDelivered = true; }, 1000);
            else handler(room);
          });
          return originalOn.call(this, event, event === 'room-message' ? message => {
            if (window.__delayDelivery && message.senderId === socket.id) setTimeout(() => { handler(message); window.__echoDelivered = true; }, 1500);
            else handler(message);
          } : handler);
        };
        const originalEmit = socket.emit;
        socket.emit = function(event, ...values) {
          window.__wirePackets.push({ event, value: values[0] });
          if (event === 'chat-message') {
            if (window.__rejectNext) { values[0] = { ...values[0], text: '' }; window.__rejectNext = false; }
            if (window.__delayDelivery) {
              const callback = values[values.length - 1];
              values[values.length - 1] = (...reply) => setTimeout(() => callback(...reply), 1500);
            }
          }
          if (event === 'leave-room' && window.__delayExit) {
            const callback = values[values.length - 1];
            if (typeof callback === 'function') values[values.length - 1] = (...reply) => setTimeout(() => callback(...reply), 1500);
          }
          if ((event === 'create-room' || event === 'join-room') && window.__delayAccess) {
            window.__accessSent = true;
            const callback = values[values.length - 1];
            values[values.length - 1] = (...reply) => setTimeout(() => callback(...reply), 1000);
          }
          return originalEmit.call(this, event, ...values);
        };
        return socket;
      };` });
  });
}
async function ready(page) {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Create room', exact: true })).toBeEnabled();
}
async function create(page, name, password = testPassword) {
  await page.getByRole('button', { name: 'Create room', exact: true }).click();
  await page.locator('#createForm').getByLabel('Your name', { exact: true }).fill('Host');
  await page.getByLabel('Room name', { exact: true }).fill(name);
  await page.locator('#createForm').getByLabel('Room password', { exact: true }).fill(password);
  await page.locator('#confirmCreateRoom').click();
  await expect(page.locator('#chat-view')).toBeVisible();
}
async function join(page, name, username, password = testPassword) {
  await page.getByRole('button', { name: 'Join room: ' + name, exact: true }).click();
  await page.locator('#joinForm').getByLabel('Your name', { exact: true }).fill(username);
  await page.locator('#joinForm').getByLabel('Room password', { exact: true }).fill(password);
  await page.locator('#confirmJoinRoom').click();
}
for (const theme of ['light', 'dark']) {
  for (const width of [320, 390, 1440]) {
    test(theme + ' theme at ' + width + 'px: dialogs, layout, and long content', async ({ page }) => {
      const errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.setViewportSize({ width, height: 850 });
      await page.addInitScript(value => localStorage.setItem('theme', value), theme);
      await ready(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.getByRole('button', { name: 'Create room', exact: true }).click();
      await expect(page.locator('#createUsername')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.locator('#createRoomModal')).not.toBeVisible();
      await create(page, 'A very long room name for tests');
      await page.getByLabel('Message', { exact: true }).fill('A'.repeat(2000));
      await page.getByRole('button', { name: 'Send message', exact: true }).click();
      await expect(page.locator('.message')).toHaveCount(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const inputBox = await page.locator('#message-input').boundingBox();
      expect(inputBox.y + inputBox.height).toBeLessThanOrEqual(850);
      await page.getByRole('button', { name: 'Room details', exact: true }).click();
      await expect(page.locator('#roomInfo')).toContainText('Host');
      await page.keyboard.press('Escape');
      await page.locator('#chat-view .js-theme-toggle').click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme === 'dark' ? 'light' : 'dark');
      expect(errors).toEqual([]);
    });
  }
}
test('two people: private-room errors, safe messages, typing, clear, and host departure', async ({ browser }) => {
  const hostContext = await browser.newContext(); const guestContext = await browser.newContext();
  const host = await hostContext.newPage(); const guest = await guestContext.newPage();
  try {
    await ready(host); await ready(guest);
    await create(host, 'Private team');
    await join(guest, 'Private team', 'Guest', 'wrong password for test');
    await expect(guest.locator('#joinForm .form-error')).toHaveText('That password is incorrect.');
    await guest.locator('#joinForm').getByLabel('Room password', { exact: true }).fill(testPassword);
    await guest.locator('#confirmJoinRoom').click();
    await expect(guest.locator('#chat-view')).toBeVisible();
    await host.getByLabel('Message', { exact: true }).fill('<img src=x onerror=alert(1)>');
    await expect(guest.locator('#typingIndicator')).toHaveText('Host is typing…');
    await host.getByRole('button', { name: 'Send message', exact: true }).click();
    await expect(guest.locator('.message')).toHaveText(/<img src=x onerror=alert\(1\)>/);
    await expect(guest.locator('#chat-box img')).toHaveCount(0);
    await expect(guest.locator('#typingIndicator')).toBeEmpty();
    await host.getByRole('button', { name: 'Clear messages on this device', exact: true }).click();
    await host.getByRole('button', { name: 'Clear messages', exact: true }).click();
    await expect(host.locator('.message')).toHaveCount(0);
    await expect(guest.locator('.message')).toHaveCount(1);
    await host.getByRole('button', { name: 'Leave room', exact: true }).click();
    await host.getByRole('button', { name: 'Close room', exact: true }).click();
    await expect(guest.locator('#lobby-view')).toBeVisible();
    await expect(guest.locator('#notice')).toHaveText('The host left and closed this room.');
    await expect(guest.locator('.room-card')).toHaveCount(0);
    await expect(guest.locator('#chat-box')).toBeEmpty();
  } finally { await hostContext.close(); await guestContext.close(); }
});
test('search preserves cards and long sessions keep only 300 rendered messages', async ({ page }) => {
  await page.route('**/socket.io/socket.io.js', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + ';const realIO = io; window.io = (...args) => { const socket = realIO(...args); window.__chatSocket = socket; return socket; };' });
  });
  await ready(page);
  const host = io('http://127.0.0.1:4175', { transports: ['websocket'] });
  try {
    await new Promise(resolve => host.on('connect', resolve));
    const salt = RoomCrypto.createSalt(); const credentials = await RoomCrypto.derive(testPassword, salt);
    await host.timeout(3000).emitWithAck('create-room', { roomName: 'Performance room', owner: 'Host', maxUsers: 10, version: 1, salt, verifier: credentials.verifier });
    const encrypted = async text => ({ ...await RoomCrypto.encrypt(credentials.key, text, 'performance room', host.id, randomUUID()), senderId: host.id, username: 'Host', type: 'user', timestamp: Date.now() });
    await expect(page.locator('.room-card')).toHaveCount(1);
    await page.evaluate(() => { window.savedCard = document.querySelector('.room-card'); });
    await page.getByRole('searchbox').fill('unmatched');
    await expect(page.locator('#emptyTitle')).toHaveText('No matching rooms');
    await page.getByRole('searchbox').clear();
    expect(await page.evaluate(() => window.savedCard === document.querySelector('.room-card'))).toBe(true);
    await join(page, 'Performance room', 'Guest');
    await expect(page.locator('#chat-view')).toBeVisible();
    // Exercise repeated renders without violating the server's message rate limit.
    for (let i = 0; i < 20; i++) {
      await host.timeout(3000).emitWithAck('chat-message', await encrypted('Message ' + i + ' ' + 'a'.repeat(100)));
    }
    await expect(page.locator('.message')).toHaveCount(20);
    // Feed a sustained-session fixture into the real renderer, without waiting for rate-limit windows.
    const history = [];
    for (let i = 0; i < 350; i++) history.push(await encrypted('History ' + i));
    await page.evaluate(messages => {
      const handler = window.__chatSocket.listeners('room-message')[0];
      for (const message of messages) handler(message);
    }, history);
    await expect(page.locator('.message')).toHaveCount(300);
    await expect(page.locator('.message').last()).toContainText('History 349');
    await page.locator('.chat-scroll').evaluate(element => { element.scrollTop = 0; });
    const before = await page.locator('.chat-scroll').evaluate(element => element.scrollTop);
    await page.evaluate(message => window.__chatSocket.listeners('room-message')[0](message), await encrypted('New while reading'));
    await expect(page.locator('#newMessages')).toBeVisible();
    expect(await page.locator('.chat-scroll').evaluate(element => element.scrollTop)).toBeLessThanOrEqual(before);
    await page.locator('#newMessages').click();
    await expect(page.locator('#newMessages')).not.toBeVisible();
    await host.timeout(2000).emitWithAck('leave-room');
    await expect(page.locator('#lobby-view')).toBeVisible();
  } finally { host.disconnect(); }
});
test('reconnection returns safely to the lobby', async ({ page, context }) => {
  await ready(page); await create(page, 'Reconnect test');
  await context.setOffline(true);
  await expect(page.locator('#message-input')).toBeDisabled();
  await context.setOffline(false);
  await expect(page.locator('#lobby-view')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#createRoomBtn')).toBeEnabled();
});

test('send renders synchronously and supports consecutive messages while delivery is delayed', async ({ page }) => {
  await probeSocket(page);
  await ready(page); await create(page, 'Latency test');
  const result = await page.evaluate(() => {
    window.__delayDelivery = true;
    const input = document.querySelector('#message-input');
    const form = document.querySelector('#messageForm');
    const start = performance.now();
    for (const text of ['First message', 'Second message']) {
      input.value = text; input.dispatchEvent(new Event('input')); form.requestSubmit();
      if (input.value !== '') throw new Error('Composer did not clear immediately');
    }
    return { count: document.querySelectorAll('.message.my').length, elapsed: performance.now() - start };
  });
  expect(result.count).toBe(2);
  console.log('Two sends rendered locally in ' + result.elapsed.toFixed(1) + 'ms with echoes/acknowledgements delayed 1500ms.');
  await expect(page.locator('.message-delivery').filter({ hasText: 'Sending' })).toHaveCount(0);
  await expect(page.locator('.message.my')).toHaveCount(2);
  await expect(page.locator('.message.my').last()).toContainText('Second message');
});

test('rejected optimistic message stays visible with a working retry', async ({ page }) => {
  await probeSocket(page);
  await ready(page); await create(page, 'Retry test');
  await page.evaluate(() => { window.__rejectNext = true; });
  await page.getByLabel('Message', { exact: true }).fill('Keep this message');
  await page.locator('#send-btn').click();
  await expect(page.locator('.message-failed')).toContainText('Keep this message');
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.locator('.message-failed')).toHaveCount(0);
  await expect(page.locator('.message.my')).toHaveCount(1);
  await expect(page.locator('.message-delivery')).toBeEmpty();
});

test('password-search flow keeps passwords and plaintext off the wire and has no saved history', async ({ page, browser }) => {
  await probeSocket(page);
  await ready(page); await create(page, 'Encrypted group');
  const privateText = 'Content that must stay inside the room';
  await page.getByLabel('Message', { exact: true }).fill(privateText); await page.locator('#send-btn').click();
  await expect(page.locator('.message-delivery')).toBeEmpty();
  const wire = await page.evaluate(() => JSON.stringify(window.__wirePackets));
  expect(wire).not.toContain(testPassword); expect(wire).not.toContain(privateText);
  const packet = await page.evaluate(() => window.__wirePackets.find(packet => packet.event === 'chat-message').value);
  expect(packet.v).toBe(1); expect(packet.ciphertext).toBeTruthy(); expect(packet.text).toBeUndefined();
  await expect(page.locator('#roomPassword')).toHaveValue('');
  const storage = await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage) }));
  expect(storage).toEqual({ local: ['theme'], session: [] });
  const guestContext = await browser.newContext(); const guest = await guestContext.newPage();
  try {
    await ready(guest); await guest.getByRole('searchbox').fill('Encrypted group');
    await join(guest, 'Encrypted group', 'Guest', 'incorrect room password');
    await expect(guest.locator('#joinForm .form-error')).toHaveText('That password is incorrect.');
    await expect(guest.locator('#chat-box')).toBeEmpty();
    await guest.locator('#joinPassword').fill(testPassword); await guest.locator('#confirmJoinRoom').click();
    await expect(guest.locator('#chat-view')).toBeVisible();
    await expect(guest.locator('.message')).toHaveCount(0);
    await page.getByLabel('Message', { exact: true }).fill('Only the live conversation'); await page.locator('#send-btn').click();
    await expect(guest.locator('.message')).toHaveCount(1);
    await expect(guest.locator('.message')).toContainText('Only the live conversation');
    await expect(guest.locator('#joinPassword')).toHaveValue('');
  } finally { await guestContext.close(); }
});

test('disconnect clears messages and drafts immediately; rejoining requires the password again', async ({ page, context }) => {
  await ready(page); await create(page, 'Temporary session');
  await page.getByLabel('Message', { exact: true }).fill('Message to forget'); await page.locator('#send-btn').click();
  await expect(page.locator('.message')).toHaveCount(1);
  await page.getByLabel('Message', { exact: true }).fill('Draft to forget');
  await context.setOffline(true);
  await expect(page.locator('#lobby-view')).toBeVisible();
  await expect(page.locator('#chat-box')).toBeEmpty();
  await expect(page.locator('#message-input')).toHaveValue('');
  await expect(page.locator('#roomPassword')).toHaveValue('');
  await context.setOffline(false);
  await expect(page.locator('#createRoomBtn')).toBeEnabled();
  await expect(page.locator('#chat-view')).not.toBeVisible();
});

test('cleared messages stay cleared when a delayed sender echo arrives', async ({ page }) => {
  await probeSocket(page); await ready(page); await create(page, 'Clear echo test');
  await page.evaluate(() => { window.__delayDelivery = true; });
  await page.getByLabel('Message', { exact: true }).fill('Do not redisplay this'); await page.locator('#send-btn').click();
  await page.locator('#clearChatBtn').click(); await page.getByRole('button', { name: 'Clear messages', exact: true }).click();
  await expect(page.locator('#chat-box')).toBeEmpty();
  await page.waitForFunction(() => window.__echoDelivered);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.locator('#chat-box')).toBeEmpty();
});

test('leaving clears local messages and private room details before the acknowledgement', async ({ page }) => {
  await probeSocket(page); await ready(page); await create(page, 'Immediate exit');
  await page.getByLabel('Message', { exact: true }).fill('Clear on exit'); await page.locator('#send-btn').click();
  await page.evaluate(() => { window.__delayExit = true; });
  await page.locator('#leaveRoomBtn').click(); await page.getByRole('button', { name: 'Close room', exact: true }).click();
  await expect(page.locator('#lobby-view')).toBeVisible({ timeout: 500 });
  await expect(page.locator('#chat-box')).toBeEmpty(); await expect(page.locator('#roomInfo')).toBeEmpty();
  await expect(page.locator('#roomTitle')).toBeEmpty();
});

test('clearing cancels pending decryption so old content cannot reappear', async ({ page, browser }) => {
  await ready(page); await create(page, 'Clear decrypt test');
  const guestContext = await browser.newContext(); const guest = await guestContext.newPage();
  try {
    await ready(guest); await join(guest, 'Clear decrypt test', 'Guest'); await expect(guest.locator('#chat-view')).toBeVisible();
    await guest.evaluate(() => {
      const original = RoomCrypto;
      window.RoomCrypto = { ...original, decrypt: async (...args) => {
        window.__decryptStarted = true;
        await new Promise(resolve => { window.__releaseDecrypt = resolve; });
        const text = await original.decrypt(...args); window.__decryptFinished = true; return text;
      } };
    });
    await page.getByLabel('Message', { exact: true }).fill('Queued private content'); await page.locator('#send-btn').click();
    await guest.waitForFunction(() => window.__decryptStarted);
    await guest.locator('#clearChatBtn').click(); await guest.getByRole('button', { name: 'Clear messages', exact: true }).click();
    await guest.evaluate(() => window.__releaseDecrypt()); await guest.waitForFunction(() => window.__decryptFinished);
    await guest.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(guest.locator('#chat-box')).toBeEmpty();
  } finally { await guestContext.close(); }
});

test('cancelled room requests cannot overwrite a later room key', async ({ page }) => {
  await probeSocket(page); await ready(page);
  await page.evaluate(() => { window.__delayAccess = true; });
  await page.locator('#createRoomBtn').click();
  await page.locator('#createUsername').fill('Host'); await page.locator('#newRoomName').fill('Cancelled request');
  await page.locator('#roomPassword').fill(testPassword); await page.locator('#confirmCreateRoom').click();
  await page.waitForFunction(() => window.__accessSent);
  await page.keyboard.press('Escape');
  await expect(page.locator('#createRoomBtn')).toBeDisabled();
  await page.waitForFunction(() => window.__accessDelivered);
  await expect(page.locator('#createRoomBtn')).toBeEnabled();
  await expect(page.locator('#chat-view')).not.toBeVisible();
  await page.evaluate(() => { window.__delayAccess = false; });
  await create(page, 'Fresh request');
  await page.getByLabel('Message', { exact: true }).fill('Correct key after cancel'); await page.locator('#send-btn').click();
  await expect(page.locator('.message-delivery')).toBeEmpty();
  await expect(page.locator('#roomTitle')).toHaveText('Fresh request');
});

test('browser policy blocks injected scripts while hostile labels remain plain text', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => {
    const script = document.createElement('script'); script.textContent = 'window.__unexpectedScript = true'; document.head.append(script);
  });
  expect(await page.evaluate(() => window.__unexpectedScript)).toBeUndefined();
  await create(page, '<img src=x onerror=alert(1)>');
  await expect(page.locator('#roomTitle')).toHaveText('<img src=x onerror=alert(1)>');
  await expect(page.locator('#roomTitle img')).toHaveCount(0);
  await page.locator('#message-input').fill('Still able to send'); await page.locator('#send-btn').click();
  await expect(page.locator('.message-delivery')).toBeEmpty();
});
