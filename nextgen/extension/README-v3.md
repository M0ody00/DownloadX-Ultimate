# Browser integration candidates

Chromium: `extension/mv3` for Chrome/Brave; `extension/edge` for Edge. Firefox: `extension/firefox`.

Firefox manifest uses `background.scripts` rather than unsupported `background.service_worker`, documented by MDN (Dec 10 2026). Firefox native-host registration and signed add-on must be done on Windows after verifying IDs.

All candidates keep original browser transfers by design. No secret cookie interception; query strings may be sensitive and must be processed only in the trusted local app.

Reference: https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background
