# Open Chat interface

Use the existing room-based product structure: lobby → create/join dialog → conversation.

Every room remains searchable by name, but a shared password is mandatory. Explain the minimum passphrase length beside the create field. Derive encryption keys only on create/join; never delay local message rendering on network confirmation. Clear messages and key references on session end. Room info explains temporary encrypted content and the fact that participants can copy or capture it. Do not promise anonymity, forensic erasure, or audited messenger-level security.

The repository's previous interface and desktop screenshot informed this cleanup: retain room names, hosts, access type, and capacity at a glance; keep chat as the primary task. Replace decorative emoji, floating cards, redundant branding, and repeated mobile overrides with a quiet, consistent interface.

Layout: a compact brand/status bar; introduction; search and create action; room list; brief room-lifecycle note. On mobile, search and create stack. Preserve the original conversation layout: full-width workspace, desktop RTRP rail, compact room header, wide rounded message bubbles, inline sender/time metadata, rounded composer with emoji/send controls, and a room-info side panel. On mobile the rail disappears and room info opens as an overlay. The message area scrolls without overlapping the header, typing status, or composer.

All colors come from the light/dark tokens in `uiLayer/design.css`. Neutral surfaces and foreground primary buttons provide the hierarchy. Green means connected; red means an error. Message metadata uses the same muted color as other secondary text. Never use opacity to reduce text contrast.

Use system fonts, 44px minimum controls, 16px inputs, one-pixel borders, 8–12px component corners, and a consistent spacing scale. Use the same SVG line icons throughout. Avoid gradients, decorative animation, remote fonts, and external image dependencies. Native dialogs handle focus and Escape. Do not disable browser zoom.

Behavior: disable pending create/join submissions; sending messages must never lock the composer while waiting for an acknowledgement. Render outgoing messages immediately and reconcile their IDs with server confirmation. Failed sends remain visible with retry. Display errors in the relevant form and show connection changes. The host closing a room returns guests to the lobby immediately. Room info explains that rooms and messages are temporary and that only 300 messages are retained on screen.
