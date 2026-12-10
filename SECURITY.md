# Security and privacy

Open Chat is an ephemeral, password-protected group chat. Searchable room names, hosts, usernames, membership counts, timing, and network addresses are metadata, not confidential content. Every room requires a password; public/password-free rooms and plaintext message submissions are rejected.

## Message protection

The browser generates a fresh 32-byte random room salt. Web Crypto derives a 256-bit root from the shared password using PBKDF2-HMAC-SHA256 with 600,000 iterations. HKDF-SHA256 with distinct context labels derives a non-exportable AES-256-GCM message key and a separate 256-bit join verifier. Only the salt and join verifier are sent to the server. The verifier does not directly reveal the message key; it acts as a bearer credential for membership and must never be returned in room listings or logs.

Each message uses a fresh random 96-bit IV and a 128-bit authentication tag. Authenticated context binds the ciphertext to the room ID, sending socket ID, and client message ID. The relay accepts only bounded encrypted envelopes and derives the sender and destination from authenticated socket membership, rather than trusting a supplied destination. Recipient browsers decrypt and verify messages. No room message history is retained by the application server or replayed to new members.

Password derivation happens when creating/joining a room; outgoing messages still render immediately. Delivery confirmation happens in the background. Retries reuse the same envelope/ID and the server suppresses recent duplicate IDs.

## Retention

Room metadata, salt, join verifier, typing state, and recent message IDs live in server RAM until the room/connection ends. There is no database, disk transcript, message logging, analytics, account history, export, or backup implemented by this application. Socket/network buffers may transiently contain ciphertext.

Browsers retain up to 300 rendered messages in memory. Pending plaintext is kept only for delivery/retry; its application references are cleared after confirmation or session cleanup. Password fields are cleared after derivation. Message DOM, drafts, outgoing queues, and room-key references are cleared on leaving, host closure, disconnect, and page exit. Returning through the browser back/forward cache reloads a fresh session. HTML uses Cache-Control: no-store; public code/style assets can be cached. Only the theme preference is written to localStorage. JavaScript cannot guarantee physical erasure of garbage-collected memory, browser crash dumps, swap, extensions, password-manager data, or forensic artifacts.

## Limits

- Anyone knowing the room password can join while space is available, and room members can copy, screenshot, record, or deliberately save plaintext. This cannot be prevented by a website.
- Use a strong, unique shared passphrase (at least 12 characters). A weak password may be guessed offline from a captured verifier/ciphertext. The join verifier is not a password-authenticated key exchange.
- This shared-password design has no forward secrecy or individual identity verification. Someone who later obtains the password and recorded ciphertext may decrypt it. Removing a socket does not make that person forget the password or previously seen messages. Close the room and create a new one with a new password when access must change.
- The server normally sees encrypted content only. However, the website operator controls the delivered JavaScript; a malicious/compromised deployment or device could steal passwords or plaintext. This implementation does not claim protection from a malicious code supplier, and is not an audited Signal/WhatsApp protocol implementation.
- Hosting/network operators may retain connection metadata or ciphertext independently of this application's code. No blanket promise about third-party retention is made.
- Serve production over HTTPS. A server restart clears all rooms. The in-memory implementation requires a single server process.

## Verification

`npm test` covers verifier-only joins, outsider/cross-room isolation, plaintext rejection, no history replay, authenticated-decryption failures, deduplication, and no-store HTML. `npm run test:ui` covers search/password entry, encrypted browser payloads, session cleanup, no chat storage, delayed delivery, retry, and responsive themes.

This project has not received an independent cryptographic security audit. Report vulnerabilities privately to harshaharshith31@gmail.com with reproduction steps; do not include real chat content or passwords.

## Implementation references

- Web Crypto: https://www.w3.org/TR/webcrypto/
- Browser key derivation: https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/deriveKey
- PBKDF2 work factor: https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
