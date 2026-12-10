# Open Chat interface

Use the existing room-based product structure: lobby → create/join dialog → conversation.

The repository's previous interface and desktop screenshot informed this cleanup: retain room names, hosts, access type, and capacity at a glance; keep chat as the primary task. Replace decorative emoji, floating cards, redundant branding, and repeated mobile overrides with a quiet, consistent interface.

Layout: a compact brand/status bar; introduction; search and create action; room list; brief room-lifecycle note. On mobile, search and create stack. The conversation uses a flex column with a scrolling message area, so the header, typing status, and composer never overlap.

All colors come from the light/dark tokens in `uiLayer/design.css`. Neutral surfaces and foreground primary buttons provide the hierarchy. Green means connected; red means an error. Message metadata uses the same muted color as other secondary text. Never use opacity to reduce text contrast.

Use system fonts, 44px minimum controls, 16px inputs, one-pixel borders, 8–12px component corners, and a consistent spacing scale. Use the same SVG line icons throughout. Avoid gradients, decorative animation, remote fonts, and external image dependencies. Native dialogs handle focus and Escape. Do not disable browser zoom.

Behavior: display errors in the relevant form, disable pending submissions, preserve unsuccessful input, and show connection changes. The host closing a room returns guests to the lobby immediately. The interface explains that rooms and messages are temporary and that only 300 messages are retained on screen.
