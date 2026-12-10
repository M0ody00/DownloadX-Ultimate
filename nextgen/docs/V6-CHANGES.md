# NextGen v6 — changes and verification scope

This release is **source-only**. It cannot be considered installed until the original
WinForms desktop project has been merged and tested on its Windows laptop.

- Node worker accepts legacy EOF-terminated JSON and **v6 newline-delimited control**:
  the desktop host may send `{"schema":1,"action":"cancel"}` to stop cleanly.
- `integration/NextGenBridgeV6.cs` is a C# bridge candidate supporting cooperative Pause,
  safe stdin signed URLs and UI progress events. **Needs Windows compilation and GUI hookup.**
- Global cooperative bandwidth budget for batch jobs via `globalSpeedLimitKBps`;
  it does not modify the OS or throttle other applications.
- Audited same-origin site snapshots with read-only change reports and SHA-256 checks.
  The comparison **does not yet save HTTP traffic using conditional GET**.
- A 32 MiB real process-kill/resume test verifies crash checkpoint recovery on Linux.
  Not a physical Windows AC-loss test.
- Real isolated Chromium/CDP smoke test is included but **was blocked by organization
  local-site policy** in this environment; no Chrome/Brave/Firefox integration claim.
- Signed URLs are redacted from batch and scheduler diagnostic results.

Remaining: original WinForms source integration, browser-profile and Native Messaging
validation on Windows, Windows 10/11 regressions, signed Firefox deployment,
site-specific video compatibility, HTTP/3 if required, PAC/enterprise SSO,
measured side-by-side IDM benchmarks, and completeness audit for every UI flow.
