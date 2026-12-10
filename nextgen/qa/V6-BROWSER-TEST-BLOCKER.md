# Chromium actual-process verification — blocked by environment policy

Date: 10 December 2026.
A real Chromium (found at `/usr/bin/chromium`) was launched with a newly
created temporary test profile, a separate unpacked MV3 DownloadX candidate,
and Chrome DevTools Protocol. The browser successfully exposed its CDP
endpoint, but navigation to `http://127.0.0.1:<port>/` was replaced with a
policy error page stating:

> 127.0.0.1 is blocked — Your organization doesn’t allow you to view this site

The local HTTP server was not contacted. No download or browser-extension
capture result can be claimed from this attempt. `extension/chromium-real.e2e.mjs`
is available as a reproducible smoke test in an environment allowing loopback
browser navigation. Do not bypass your organization's network policy.

Firefox/Edge/Brave normal user profiles, signed Firefox deployment, and
Windows Native Messaging integration remain unverified. The existing mocked
extension tests are separate and passed locally.
