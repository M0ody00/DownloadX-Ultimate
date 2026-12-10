# DownloadX Ultimate — Ahmed Nasr

Private development repository for **DownloadX Ultimate**, an independent Windows download manager.

## Current project state / الحالة

- **Installed on user's Windows laptop:** DownloadX Ultimate v0.9.0.0; the original IDM installation remains unchanged.
- **Latest independent development package:** NextGen v7 + Cloud QA. It is not yet integrated into the Windows executable.
- **Real IDM parity / superiority:** not yet demonstrated.
- **Canonical Windows folder:** `C:\Users\AHMED\Desktop\DownloadX Ultimate`. Do not create duplicate app installations or overwrite downloads.

## Activate cloud tests from a phone

1. Upload the exact archive **`DownloadX-NextGen-v7-CloudQA-Ready.zip`** to this repository's **root** using GitHub's **Add file → Upload files**. Upload the ZIP **without renaming it**.
2. The GitHub Actions workflow **DownloadX NextGen v7 / Independent Cloud QA** will run on Ubuntu and Windows automatically when this ZIP is committed. Or use **Actions → Run workflow**.
3. The workflow verifies SHA-256 (`132078b8c19736af0e89e8273be9bc24780c9772a1c51e53d2f4de5df681fc7e`), extracts the source in a temporary runner directory, runs independent Node tests, crash/resume QA, the feature acceptance report, and C# bridge compilation on hosted Windows.
4. Inspect both jobs' conclusions. Failing checks are genuine blockers to correct before integrating the canonical Windows application.

**Important:** The current repository does not yet contain the source ZIP. The workflow cannot run meaningful project tests until the package is uploaded. No local Windows app, user downloads, or registry settings are changed by the workflow.

## Security / الأمان

Keep this repository **private**. Do not commit passwords, browser cookies, personal URLs, user data, `Data/`, credentials or logs from the installed app. ZIP is a source/QA package, not a release EXE.

## Integration policy

Only after cloud QA passes and the Windows laptop reconnects: verify the original project and stage NextGen into `Source\NextGen`; review and connect source in the original application; build and run full real-world acceptance tests. **Never present passing offline tests as 100% IDM parity.**
