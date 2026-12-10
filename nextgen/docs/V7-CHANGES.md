# NextGen v7 — verified additions (2026-12-10)

## Confirmed offline source changes

1. **Conditional site snapshot reuse (`304`)**: `mirrorWebsite` accepts an explicitly supplied, SHA-256-verified `previousDirectory` and optionally a trusted report SHA-256. On authorized same-origin sites, **binary assets** with a trusted ETag or Last-Modified are conditionally requested. A server 304 allows a byte-for-byte file **copy** into the new snapshot; no hard links to the prior archive and no overwrites. HTML and CSS are re-requested to keep discovery and rewrite logic accurate. If the asset changes, it is downloaded normally. Copy size counts against the archive cap. The previous snapshot and its contents remain untouched.
2. **Durable scheduler state (`scheduler/state-store.mjs`)**: unique exclusive `.swap-PID-UUID` temporary file, `fsync` before atomic rename, best-effort directory flush and validation of any existing persistent state. A stale temporary file from a power failure no longer prevents the next save. Corrupted state is *preserved and refused*, never overwritten with a fresh queue by guessing.
3. **Focused regression tests**: conditional unchanged/changed assets, verified archives, cross-root refusal, corrupt state, stale swap and preserved existing files. Retain the previous v6 QA suite.

## Still blocked / unverified

- Installed Windows application remains `DownloadX Ultimate v0.9.0.0` on an offline laptop.
- Browser Chromium real-profile integration remains unverified: in the Linux environment `http://127.0.0.1` is blocked by enterprise browser policy. This test is deliberately **excluded** from successful counts.
- No Windows executable was built, no installed data changed, and no fair IDM speed comparison was performed.
- Full-content web sync (HTML, CSS, or cross-origin), HTTP/3, production browser auth/session capture and full enterprise proxy support remain unimplemented or limited.

**No offline test number is equivalent to a percentage of IDM functionality.**
