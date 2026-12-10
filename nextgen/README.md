# DownloadX Ultimate — NextGen v7 | Independent integration source package

**Ahmed Nasr · 10 December 2026**

## Cloud QA addition / تطوير من الموبايل

**New non-destructive cloud-runner workflow**: `.github/workflows/nextgen-cloud-qa.yml`
can run the independent source tests on Linux and a hosted Windows runner once
committed to a **private** GitHub repository. It also checks a real C# compiler
and the candidate bridge on Windows. See `docs/CLOUD-QA-HANDOFF.md`.

Run `node qa/readiness.mjs` for acceptance-gate evidence, **not an invented parity
percentage**. The installed desktop app v0.9 is still untouched.

## Status / الحالة

- **Installed Windows application:** `DownloadX Ultimate v0.9.0.0`, in `C:\Users\AHMED\Desktop\DownloadX Ultimate`. The laptop is currently offline. This archive **does not** update its EXE, user downloads, desktop shortcut, or original IDM.
- **This deliverable:** consolidated, independently testable Node.js 22+ source, C# integration *candidate* and Windows staging/verification scripts. It is **not** an installed program, or verified 100% IDM parity/superiority.
- **Goal:** after the laptop reconnects, inspect and integrate the source into the single existing canonical project, then verify real Windows behavior and fair IDM benchmarks.

## V7: what's actually new

**Verified conditional website sync:** A previous local site snapshot is SHA-256 checked before use. Binary assets (e.g. images/fonts) with ETag or Last-Modified get conditional HTTP requests, and successful `304 Not Modified` responses reuse their existing bytes by making an independent copy to a NEW archive. HTML/CSS are still fetched so internal links and CSS dependency discovery can be rebuilt. The snapshot CLI reports the number of reused assets, saved bytes, and transferred bytes. New/changed assets are downloaded. Old snapshots are never changed or deleted. Tests: `site/conditional-sync.test.mjs`.

**Crash-safe scheduler state:** New `scheduler/state-store.mjs` writes unique temporary files, flushes and atomically renames them, and refuses corrupt state while preserving the file for review. Prior crash leftovers cannot block subsequent saves. Tests: `scheduler/state-store.test.mjs`.

Prior v1–v6 features remain included: segmented HTTP/1.1–HTTP/2, safe SHA-256-verified resume, concurrency adaption, HTTP/SOCKS5 proxies, signed-link renewal, queue/batch priorities and shared speed cap, authorized video tools, bounded site archiving, candidate browser add-ons, logon scheduler and proposed C# WinForms bridge.

## Independent test / الاختبارات

```bash
node --version               # Node.js 22 or later
node --test                  # all included unit/integration fixtures
node qa/crash-resume.e2e.mjs # additional hard process termination/resume exercise
node extension/chromium-real.e2e.mjs  # optional; may be blocked by browser policy
```

**Scope:** local Linux/test servers and browser stubs; no claims about Windows 10/11, authorized real sites, full IDM parity, or general browser profiles. See `docs/TEST-SCOPE.md`, `docs/PARITY-ACCEPTANCE.md` and `docs/ACCEPTANCE-MATRIX.json`.

## Windows staging when the laptop is back

1. Extract this ZIP on the laptop; retain only the latest intended package and checksum for verification. Do not delete anything from the desktop or D: without inspecting it and receiving permission.
2. Run **preview** from the extracted folder:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\integration\Integrate-When-Online.ps1
```

3. After successful preview and source review, stage the sources into `Desktop\DownloadX Ultimate\Source\NextGen` using explicit `-Stage`, but only if the folder is not already occupied. An existing staged folder is intentionally preserved and demands review before replacement.
4. Compile the candidate bridge in isolation using `integration\Verify-Bridge-Compile.ps1`, then integrate the original WinForms buttons/progress and rerun the original app's QA. Staging **alone** does not connect the engine to the EXE.
5. Verify Chrome/Brave/Edge/Firefox with the user's permission on representative sites; compare real performance and hashes directly against installed IDM. Until the feature acceptance matrix is satisfied, never label it 100%.

## Privacy and safety

No credentials embedded in URLs, no cross-origin auth header leaks, no automatic deletion or overwrite of existing user outputs. Reusing an archived asset first requires a verified local archive. Browser capture retains the original browser download by default. Do not use on protected/unauthorized content or to evade DRM.

**English:** V7 adds SHA-256-verified conditional site snapshots and power-loss-resistant scheduler state. The Windows installation remains untouched, and complete IDM equivalence is not yet certified.
