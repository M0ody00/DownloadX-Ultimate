# DownloadX Integration Module Ultimate

Chromium popup provides native health handshake, retry/reconnect, automatic capture/takeover settings, video/audio overlay toggle, download dialog toggle, live browser/native queue, browser pause/resume and native fallback, media selection and site exclusions. Only trusted extension pages can request queue data or change site policy. Queue shows recent browser downloads and active takeover tasks, not all WinForms tasks. URLs/credentials are not persisted by the dashboard.

Use Get-BrowserIntegration.ps1 for read-only Chrome/Brave/Edge detection and registration diagnostics. Install/load the staged extension through the browser's supported extensions UI, then register the exact extension ID using -Register -Browser ... -ExtensionId ... . No forced installation, developer-mode bypass, browser policy modifications or store publication. Version 0.5.0 requires Chrome/Chromium 120+ and Node 22+. The extension source is kept in the verified NextGen handoff; browser-store automatic updates require an actual signed store listing. No store listing or live Windows profile integration is claimed. Preserve the existing host and canonical folder.

Quality selection delegates to the existing video tool; signed-in browser sessions use the browser-owned path when native proof is unavailable. No DRM bypass or cookie extraction.
