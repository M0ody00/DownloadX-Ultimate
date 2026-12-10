# Browser Integration v3 — Standalone Candidate

The complete Manifest V3 candidate is located in `extension/mv3/`.

- Self-contained: includes its own `capture-policy.mjs` module, service worker, popup, and video overlay.
- Localized Arabic/English popup; safe capture policy supports file extensions, MIME types, site exclusions and de-duplication by browser download ID.
- Native host remains `com.downloadx.host`, matching the intended DownloadX Windows native-messaging identity.
- The browser download is **never canceled** merely because the native host accepted a queue request. This can result in two copies.
- No cookie permission, hidden credential extraction, DRM bypass or audio decryption.
- Requires a separate permissioned user install and real Chrome/Brave/Edge tests once Windows is available.

Load the unpacked `extension/mv3` directory only after validating the installed native host and actual browser permissions. The v0.9 extension inside the Windows project is unchanged until integration approval.

V3 additions: `extension/edge` and `extension/firefox`, with separate native host requirements; see `extension/firefox/README.md`.
