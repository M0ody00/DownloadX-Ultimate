# Chromium browser testing result — v7

Attempted: `node extension/chromium-real.e2e.mjs` using installed `/usr/bin/chromium` and an isolated temporary profile.

**Blocked, NOT passed:** browser rendered `chrome-error://chromewebdata/` with `127.0.0.1 is blocked — Your organization doesn’t allow you to view this site`; fixture server saw **0 requests**.

The test remains available for a different network/environment. It cannot validate Chrome/Brave/Edge/Firefox daily profiles, Windows Native Messaging, auth/cookies or handoff from this container. Do not count it among successful tests.
