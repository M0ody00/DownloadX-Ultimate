# DownloadX NextGen v6 — measurable advantage protocol

The goal is an independently verified alternative that can **match or outperform IDM in defined tasks**, not a universal marketing claim.

## Locally executable benchmarks

Run `node benchmark/bench-cli.mjs --bytes=4194304 --rounds=3 --workers=4`.
This uses a temporary loopback fixture and checks SHA-256 for **every** output. It benchmarks **fixed** and **adaptive** v5 policies under identical local-server conditions. This is only a sanity check of overhead and correctness, not an Internet speed comparison.

## Real IDM comparative run (later, on Windows)

1. Use a test file you own, served over the same origin with unchanging ETag and SHA-256. Record total byte size and SHA-256.
2. Disable browser caches, use the same proxy, power mode, network route and connection policy, and avoid concurrent network traffic.
3. Run downloads through **installed IDM** and **integrated DownloadX** on the same laptop. Rotate the order (IDM/DownloadX/DownloadX/IDM) to mitigate time-of-day bias.
4. Collect raw timestamps, throughput, CPU, memory, retry counts, integrity verification and network latency. Record the server HTTP protocol (1.1, 2 or 3).
5. Repeat at least 5 times on each of three network conditions: stable broadband, bandwidth-limited/latency-limited, and interrupted/reconnected.
6. Compare median speed, p95, success rate, power usage and integrity, not just best-case throughput. Do not announce superiority if evidence is incomplete.
7. List downloads requiring cookies, expiring URLs and HLS/DASH separately; mark DRM/rights-restricted cases unsupported, not security bypass tasks.

The `benchmark/measure.mjs` comparison function refuses to compare runs with different SHA-256 or byte counts. All reported throughput comparisons are evidence-backed only after Windows tests.
