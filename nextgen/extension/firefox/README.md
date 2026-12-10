# Firefox MV3 candidate — NOT installed/signed/certified

- Firefox **does not support `background.service_worker`** as of the official MDN documentation checked Dec 10, 2026. Uses nonpersistent `background.scripts` instead.
- Does not use Chrome's `chrome.*` callback messaging model; uses `browser.*` Promise API.
- Firefox native messaging expects its own host manifest registration and `allowed_extensions` containing the matching extension ID. Do not overwrite the Chrome/Brave/Edge native host registration.
- Requires add-on signing for normal Firefox user installations. The supplied local ID and template are **not** a signed, verified Firefox add-on.
- No user cookies, session tokens, page contents, video DRM or hidden authorization headers are extracted. Browser original download remains intact.
- Local mock tests are not a substitute for testing Firefox on the user's Windows desktop.

Official references:
https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background
https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging
