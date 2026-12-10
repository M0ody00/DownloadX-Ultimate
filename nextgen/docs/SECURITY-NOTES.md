# v6 Security Review Notes

New safeguards: shared batch error sanitization, scheduler redacted failure logs,
read-only SHA256-verified snapshot comparisons, and cooperative worker cancellation.
Source package only; Windows installation not changed.

1. No URL credentials embedded in URL strings. Signed links enter via standard input; report/log/error diagnostics mask URL query tokens and authorization credentials.
2. Cross-origin redirects strip cookie, authorization, referer, X-Auth-Token, X-Session-Token, X-CSRF-Token, X-API-Key; HTTPS-to-HTTP redirects are blocked.
3. A configured HTTP or SOCKS proxy never silently falls back to direct access.
4. Completed chunks are re-hashed on restart and validated against a strong source identity; final files are created via no-overwrite hard link. Ownership locks prevent two jobs writing to the same target.
5. Adaptive connections honor 429 and Retry-After rather than fighting server rate controls.
6. Website mirror stays within the same origin, respects robots, enforces resource counts/sizes, rewrites CSS references only for saved files, and disables archived scripts via CSP.
7. Staging requires hashes and the exact Windows owner/baseline; there is no automatic EXE update, deletion, registry change or external service installation.
8. Firefox integration/signing, real browser session consent, Windows ACL validation and real external-website security audit remain pending.

## NextGen v5 changes
- User must explicitly request signed-link renewal. New URL only matches an origin recorded in a new checkpoint, strong ETag, byte count and range mode. Old v4 checkpoints continue with original URL; they cannot be renewed without same-origin metadata.
- Unexpected gzip content-encoding for ranged responses is rejected.
- Site archive auditor validates each file and report digest (when separately provided). It performs no network or writes.
- Scheduler retries are bounded, maintain the original scheduled filename and never replace a user file.
- Playlist download is opt-in with a maximum of 100 entries; subtitle languages validated. No DRM bypass.
