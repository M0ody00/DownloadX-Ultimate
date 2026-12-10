# Run checks from the phone while the Windows laptop is offline

This package contains a GitHub Actions workflow at `.github/workflows/nextgen-cloud-qa.yml`.
It executes independent Node.js tests on **both Linux and Windows cloud runners**,
checks the SHA-256 package manifest, force-kill/resume regression, and compiles
`NextGenBridgeV6.cs` on Windows. No installation, production deployment, remote
access, credential transfer, or Windows registry changes are performed.

**To activate:** create a **new private GitHub repository** for DownloadX (do not
reuse unrelated repositories); upload/commit the **extracted contents of this
package** into its root, including the hidden `.github` folder, then open
Actions > DownloadX NextGen source QA > Run workflow. GitHub Actions limits,
permissions, and potential plan usage/costs depend on the user's GitHub account.
No repository has been created or pushed by this package. A `.zip` file uploaded
without extracting/committing does not install a GitHub workflow.

**When the laptop is on:** verify the canonical project separately with
`integration/Inspect-Windows-Only.ps1 -RequireInstalled`, then run the read-only
`integration/Integrate-When-Online.ps1` preview. Staging is not a functional
WinForms integration. Do not run `-Stage` without verifying the current sources.

**Evidence policy:** `node qa/readiness.mjs` reports 29 acceptance gates,
individual coverage statuses and the missing production certification. Test
count is not a percentage of IDM compatibility. Real IDMan performance and
browser-profile tests must happen under authorized, controlled conditions.
