# Windows integration checklist — not executed while laptop is offline

Baseline: `C:\Users\AHMED\Desktop\DownloadX Ultimate\DownloadX.Desktop.exe` version `0.9.0.0`, company `Ahmed Nasr`.

## Before changes
- [ ] Laptop connected and original DownloadX source/EXE and actual queue/settings audited.
- [ ] All user data left intact; no deletion of personal files or original IDM.
- [ ] Verify the v6 ZIP SHA-256 (reported with the file) and run package verification script in preview-only mode.
- [ ] Ensure Node.js 22+ and Windows compiler/.NET Framework available.
- [ ] Only one canonical Desktop project folder is used; no parallel installs or backups on Desktop.
- [ ] Ensure no active downloads before closing the GUI gracefully.

## Source stage and activation
- [ ] Stage v6 sources inside `Source\NextGen` without replacing executable.
- [ ] Diff the original `DownloadX.Desktop.cs` and build scripts with the bridge candidate. Integrate only after review.
- [ ] Hook worker process events for progress, worker count, speed, ETA, pause and cancellation without blocking WinForms UI.
- [ ] Keep legacy FTP/FTPS/HLS workflows intact and preserve the current queue.xml format.
- [ ] Enable adaptive/automatic chunk parameters by user-controlled options and preserve old checkpoints.
- [ ] Browser integration uses user-approved permissions and never cancels browser downloads before success acknowledgement is verified.
- [ ] Test Chromium profiles, Firefox signed extension and Edge when available.
- [ ] Install scheduled tasks only after explicit user approval, preserving Windows security prompts.

## Release gates
- [ ] Original Windows 73 regression checks still pass, including Arabic/English switching and actual UI screenshot review.
- [ ] Complete NextGen v6 Node tests pass **on Windows**.
- [ ] Native host → WinForms → Node bridge → disk download tested end-to-end with SHA-256.
- [ ] Real CDN HTTP/1.1 and HTTP/2 transfer, redirects, HTTP 403, expired signed URL and proxies tested.
- [ ] Stress files, cancellation, network loss and resume scenarios pass with no user data loss.
- [ ] Benchmark IDM and DownloadX objectively by same URL/file/SHA/network/timeout/CPU.
- [ ] Only after successful build and tests, update the single canonical EXE and shortcut; no duplicate old versions.
- [ ] Update QA-status, failure list, new version metadata and report explicitly what remains unsupported.


## NextGen v7 additional checks before activation

- Verify the v7 external ZIP SHA-256 and package manifest; never run downloaded setup scripts without reviewing them.
- Inspect preexisting `Source\NextGen` if present. The script refuses overwriting it. Only after checking provenance and getting explicit authorization should a replacement or migration occur.
- Compile the v6-compatible C# bridge candidate, then connect the current original WinForms Start/Pause/Resume/Progress bindings; **staging is not feature integration**.
- Test `304 Not Modified` binary reuse from a previously verified site snapshot and preservation of the previous directory.
- Test scheduler state after force termination and after sign-out, especially the logon-only task limitation; verify no corrupted state is overwritten.
- Compare at least 3 site types, 4 browsers, signed/expired URLs with explicit consent, protected content denial, and transfer crash recovery.
- Benchmark against the installed official IDM under identical conditions (file SHA-256, bandwidth, network, CPU, disk, median and p95).
- Do not certify 100% or declare superiority without an agreed per-feature acceptance sheet signed off after real Windows QA.
