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

## Audit follow-up: access boundaries and session cleanup

The follow-up project review added explicit origin checks to both Socket.IO transports. A request with a browser Origin must use the same host or an explicitly configured ALLOWED_ORIGINS entry. Missing-Origin native clients remain possible and must still authenticate with the room verifier; Origin is not a replacement for room authentication. Opaque/malformed origins are rejected. Connection event volume, room-list refreshes, and typing broadcasts are bounded per connection. Excess snapshot requests are coalesced without removing lobby membership, so returning users still receive updates. This does not replace hosting-level connection limits or protection against distributed denial of service.

Render's RENDER_EXTERNAL_URL is also accepted as the public origin, so reverse-proxy host rewriting does not block the hosted UI. Custom cross-origin frontends must be explicitly configured. See the [Socket.IO origin rules](https://socket.io/docs/v4/handling-cors), [browser CSP guidance](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CSP), and [Render's public URL variable](https://render.com/docs/environment-variables).

The frontend uses an external theme initializer so a restrictive Content Security Policy can reject arbitrary inline/eval scripts, framing, object embedding, and fallback form submissions. Only frontend assets are exposed by Express; server files, environment files, Git metadata, and repository documents are outside its static root. HTTPS clients receive HSTS. Socket handshake/polling responses also use no-store.

Leaving now clears local content and key references before waiting for a server acknowledgement. Clear-chat advances a display generation so queued decryption cannot restore cleared content; sender echoes do not recreate removed outgoing messages. Room titles and member details are cleared on exit. Create/join operations cannot overlap while an access request is pending; an expired pending access request resets the connection so a late response cannot install the wrong room key.

Regression tests cover these boundaries, rejected malformed/oversized packets, continued service after rejected/flooding clients, hostile labels, browser script injection, delayed delivery/exit/decryption, and cancelled room access. A credential-pattern scan of tracked files, Office XML, and Git text history found no matching embedded private keys or provider tokens. Such scans are pattern-limited and do not establish that all historical artifacts or personal information are private. Documents/screenshots committed to the public GitHub repository remain public; application chat history is separate and is not committed.
