# Microsoft Edge Chromium MV3 candidate — not installed on desktop

Use the SAME JS modules from ../mv3 (`background.js`, `capture-policy.mjs`, `popup.html`, `popup.js`, `video-overlay.js`) alongside this Edge-specific manifest. The release pack includes them so this folder can be loaded unpacked.

Native messaging requires an authorized manifest; Edge may check its own registry entries and compatible Chrome host registrations. Do not change the user's browser settings without review. Verify the actual extension ID in `allowed_origins` on the Windows device.

References:
https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/native-messaging
https://learn.microsoft.com/en-us/microsoft-edge/extensions-chromium/developer-guide/port-chrome-extension
