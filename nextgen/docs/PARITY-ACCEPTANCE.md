# DownloadX v7 — function-by-function IDM acceptance matrix

The comparison target is Internet Download Manager 6.43 Build 20 (released 2026-12-03 according to the official release history). Source: https://www.internetdownloadmanager.com/news.html
Official IDM capabilities: https://www.internetdownloadmanager.com/features2.html ; https://www.internetdownloadmanager.com/articles/scheduler.html

| Domain | Independent NextGen v7 source | Required before certification |
|---|---|---|
| Segmented HTTP/1.1 | Local range/checkpoint/hash tests pass | Integrated C# UI, real servers, high-volume and power-loss benchmarks |
| HTTP/2 | Local TLS ALPN fixture passes | Real CDNs, connection reuse, equal-condition IDM speed comparisons |
| Adaptive concurrency | AIMD limiter for 429/503 and recovery passes local tests | Real-site 429/503 policy checks; reliability under slow/metered networks |
| HTTP/3 | Not implemented | Implement and verify only if explicitly required in acceptance spec |
| Proxy | HTTP CONNECT, SOCKS5 user/password in local tests | PAC/system proxy, NTLM/Negotiate and Windows VPN handling |
| Browser | Chrome/Brave MV3 and Firefox candidate mocks; v0.9 isolated browser tests earlier | Real daily profiles, extension signing, headers, cookies with explicit consent, session expiry |
| Video | yt-dlp/FFmpeg plans, previous v0.9 local HLS tests | Quality/track picker UI, real authorized non-DRM DASH/HLS/live cases |
| Site Grabber | Same-origin robots-aware mirror, CSS imports/images/fonts, conditional 304 binary reuse from SHA256-verified archives | Full HTML/CSS incremental reuse, filters and representative large site verification |
| Scheduling | Crash-safe state saving, repeat/retry planning and Windows logon task proposal | Windows GUI wiring, task launch and real power-loss trials |
| Desktop UI | Original v0.9 WinForms Arabic RTL, owner, theme | Integrate v6-compatible candidate bridge into v7, design/regression, DPI/accessibility, full locale edge cases |
| Privacy | No-overwrite, signed URL stdin, cross-origin credential removal, redacted logs | Threat modeling, user-facing consent and Windows ACL checks |
| Speed superiority | Synthetic local benchmark available, no measured IDM data | Exact same-file SHA256, CPU/memory/energy, median and p95, timed real measurements |
| Reliability | Unit tests and bounded local integration tests | Real Windows 10/11, browsers, lost power/WiFi, 1–100GB files |

**Pass/fail rule:** never report 100% IDM functional parity or superiority before the *entire agreed feature matrix* passes real-device certification. Source-level tests alone cannot prove it.
