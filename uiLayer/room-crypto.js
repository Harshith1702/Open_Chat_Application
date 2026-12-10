/* Browser-only keys. The relay receives a join verifier and authenticated ciphertext. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RoomCrypto = api;
})(globalThis, () => {
  'use strict';
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const iterations = 600000;
  function bytesToBase64(bytes) { return btoa(String.fromCharCode(...bytes)); }
  function base64ToBytes(value) {
    if (typeof value !== 'string' || value.length > 8100) throw new Error('Invalid encrypted data.');
    const bytes = Uint8Array.from(atob(value), char => char.charCodeAt(0));
    if (bytesToBase64(bytes) !== value) throw new Error('Invalid encrypted data.');
    return bytes;
  }
  function ready() {
    if (!globalThis.crypto?.subtle) throw new Error('Encrypted chat requires HTTPS or localhost and a current browser.');
  }
  function createSalt() { ready(); return bytesToBase64(crypto.getRandomValues(new Uint8Array(32))); }
  async function derive(password, saltValue) {
    ready();
    if (typeof password !== 'string' || password.length < 12 || password.length > 128) throw new Error('Use a room password of 12–128 characters.');
    const salt = base64ToBytes(saltValue);
    if (salt.length !== 32) throw new Error('Invalid room encryption settings. Refresh and try again.');
    const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
    const rootBytes = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, material, 256));
    try {
      const root = await crypto.subtle.importKey('raw', rootBytes, 'HKDF', false, ['deriveKey', 'deriveBits']);
      const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode('Open Chat message key v1') }, root, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      const verifierBytes = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode('Open Chat join verifier v1') }, root, 256));
      const verifier = bytesToBase64(verifierBytes);
      verifierBytes.fill(0);
      return { key, verifier };
    } finally { rootBytes.fill(0); }
  }
  function context(roomId, senderId, clientId) { return encoder.encode(JSON.stringify(['open-chat-v1', roomId, senderId, clientId])); }
  async function encrypt(key, text, roomId, senderId, clientId) {
    if (typeof text !== 'string' || !text.trim() || text.length > 2000) throw new Error('Enter a message of up to 2,000 characters.');
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: context(roomId, senderId, clientId), tagLength: 128 }, key, encoder.encode(text));
    return { v: 1, clientId, iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(ciphertext)) };
  }
  async function decrypt(key, message, roomId) {
    if (message.v !== 1) throw new Error('Unsupported encrypted message.');
    const iv = base64ToBytes(message.iv);
    const ciphertext = base64ToBytes(message.ciphertext);
    if (iv.length !== 12 || ciphertext.length < 17 || ciphertext.length > 6016) throw new Error('Invalid encrypted message.');
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: context(roomId, message.senderId, message.clientId), tagLength: 128 }, key, ciphertext);
    const text = decoder.decode(plaintext);
    if (!text.trim() || text.length > 2000) throw new Error('Invalid decrypted message.');
    return text;
  }
  return Object.freeze({ createSalt, derive, encrypt, decrypt });
});
