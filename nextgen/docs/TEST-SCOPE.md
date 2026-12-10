# v7 local verification scope

Additional v7 tests cover conditional binary 304 reuse, SHA256-verified old archives, source mismatch refusal, crash-safe scheduler state writes and recovery. Retained v6 tests cover graceful stdin Pause/Resume, shared rate limiting,
read-only website snapshot change detection, and signed URL redaction in batch
results. The optional real Chromium test is blocked by environment policy and
is **not counted as passed**. A separate forced process-kill crash test was
run and must not be called a physical Windows power-loss certification.

Run `node --test` with Node.js >=22. This suite has no npm dependencies and uses locally created HTTP servers, TLS certificates and browser API stubs.

Coverage:
- HTTP/1.1 / HTTP/2 segmented and single-stream download; resume, strong validators, SHA-256, error/retry, no overwrite.
- Authenticated HTTP proxy, HTTPS CONNECT, and SOCKS5 username/password with remote hostname, real local HTTPS TLS verification and fail closed.
- Stdin JSON worker with end-to-end local download and rejected unsupported actions.
- URL preflight Range support and conservative connection hints.
- Batch categorization, prioritization, global concurrency, duplicates and output collisions.
- Chrome-compatible and Firefox-specific MV3 extension mock event handling and original-browser-download preservation.
- Local videos/site mirror/scheduler/process safety modules, plus Windows stage script static policy checks.

**NOT COVERED:** actual Windows EXE compilation with integration candidate, genuine browser profiles, Firefox add-on signing, Windows Task Scheduler execution, real large CDN/HTTP3 throughput, inaccessible/premium media or every IDM feature. Tests prove bounded scenarios, not 100% IDM equivalence.

## v5-specific validations
AIMD throttle, Retry-After, auto chunk size, speed smoothing, local benchmark integrity, matching-file comparison guard, CSS/font import archive, redacted diagnostic strings, and cross-origin sensitive header stripping. Windows GUI bridge is review-only and cannot be certified without the laptop.
