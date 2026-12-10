<##
DownloadX NextGen v7 — verify or stage source. NEVER activates the new engine.
The stable v0.9 application, its Desktop shortcut, IDM, queued downloads and
user files remain untouched. This script does not delete existing project files.

Usage:
  powershell -File .\integration\Integrate-When-Online.ps1            # verify only
  powershell -File .\integration\Integrate-When-Online.ps1 -Stage     # stage source
##>
[CmdletBinding()]
param(
  [string]$ProjectRoot = (Join-Path ([Environment]::GetFolderPath('Desktop')) 'DownloadX Ultimate'),
  [switch]$Stage
)
$ErrorActionPreference = 'Stop'
$pack = Split-Path -Parent $PSScriptRoot
$manifestPath = Join-Path $pack 'sha256-manifest.json'
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {throw 'PACKAGE_HASH_MANIFEST_MISSING'}
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($manifest.schema -ne 7 -or $manifest.version -ne 'v7') {throw 'UNEXPECTED_PACKAGE_MANIFEST'}
$entries = $manifest.files
if ($entries.Count -lt 65) {throw 'PACKAGE_FILE_LIST_INCOMPLETE'}
foreach ($entry in $entries) {
  $relative = [string]$entry.path
  if ($relative.StartsWith('/') -or $relative.Contains('..') -or $relative.Contains(':') -or
      $relative.Contains('\\') -or $relative -notmatch '^[a-zA-Z0-9_./-]+$') {
    throw ('PACKAGE_PATH_INVALID: ' + $relative)
  }
  $source = Join-Path $pack ($relative.Replace('/', '\'))
  if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {throw ('PACKAGE_FILE_MISSING: ' + $relative)}
  $item = Get-Item -LiteralPath $source -Force
  if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {throw ('PACKAGE_SYMLINK_REFUSED: ' + $relative)}
  $actual = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne ([string]$entry.sha256).ToLowerInvariant()) {throw ('PACKAGE_HASH_MISMATCH: ' + $relative)}
}
Write-Output ('NEXTGEN_PACKAGE_HASHES_VERIFIED=' + $entries.Count)
$exe = Join-Path $ProjectRoot 'DownloadX.Desktop.exe'
$sourceRoot = Join-Path $ProjectRoot 'Source'
if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot 'portable.flag') -PathType Leaf)) {throw 'CANONICAL_PORTABLE_FOLDER_MISSING'}
if (-not (Test-Path -LiteralPath $exe -PathType Leaf) -or
    -not (Test-Path -LiteralPath $sourceRoot -PathType Container)) {throw 'CANONICAL_APP_MISSING'}
$version = [Reflection.AssemblyName]::GetAssemblyName($exe).Version.ToString()
if ($version -ne '0.9.0.0') {throw ('UNEXPECTED_BASELINE_VERSION: ' + $version)}
$owner = ([Diagnostics.FileVersionInfo]::GetVersionInfo($exe)).CompanyName
if ($owner -ne 'Ahmed Nasr') {throw 'UNEXPECTED_COMPANY'}
$node = (Get-Command node.exe -ErrorAction Stop).Source
$nodeVersion = (& $node --version)
if ($LASTEXITCODE -ne 0 -or [int]($nodeVersion -replace '^v([0-9]+).*$', '$1') -lt 22) {
  throw ('NODE_22_REQUIRED: ' + $nodeVersion)
}
Push-Location $pack
try { & $node --test; if ($LASTEXITCODE -ne 0) {throw 'NEXTGEN_OFFLINE_QA_FAILED'} }
finally {Pop-Location}
Write-Output 'NEXTGEN_OFFLINE_TESTS_PASSED=TRUE'
if (-not $Stage) {
  Write-Output 'PREVIEW_ONLY_NO_PROJECT_CHANGES=TRUE'
  Write-Output 'Add -Stage to stage sources. The stable EXE is never replaced by this script.'
  exit 0
}
if (Get-Process -Name 'DownloadX.Desktop' -ErrorAction SilentlyContinue) {
  throw 'CLOSE_DOWNLOADX_GRACEFULLY_BEFORE_STAGING'
}
$destination = Join-Path $sourceRoot 'NextGen'
if (Test-Path -LiteralPath $destination) {throw 'NEXTGEN_SOURCE_ALREADY_EXISTS_REQUIRES_REVIEW'}
$pending = Join-Path $sourceRoot ('NextGen.pending-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $pending -ErrorAction Stop | Out-Null
# A failed copy leaves its uniquely identified pending folder intact for review.
foreach ($folder in @('engine','extension','scheduler','video','site','batch','benchmark','security','docs','qa','integration','.github')) {
  Copy-Item -LiteralPath (Join-Path $pack $folder) -Destination (Join-Path $pending $folder) -Recurse -ErrorAction Stop
}
foreach ($name in @('README.md','package.json','sha256-manifest.json','nextgen.mjs','nextgen.test.mjs')) {
  Copy-Item -LiteralPath (Join-Path $pack $name) -Destination (Join-Path $pending $name) -ErrorAction Stop
}
foreach ($entry in $entries) {
  $relative = [string]$entry.path
  $target = Join-Path $pending ($relative.Replace('/', '\'))
  if (-not (Test-Path -LiteralPath $target -PathType Leaf)) {throw ('STAGED_FILE_MISSING: ' + $relative)}
  $hash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($hash -ne ([string]$entry.sha256).ToLowerInvariant()) {throw ('STAGED_HASH_MISMATCH: ' + $relative)}
}
Move-Item -LiteralPath $pending -Destination $destination -ErrorAction Stop
Write-Output ('NEXTGEN_STAGED_IN_ONE_PROJECT_FOLDER=' + $destination)
Write-Output 'BASELINE_DOWNLOADX_EXE_UNCHANGED=TRUE'
Write-Output 'ORIGINAL_IDM_UNCHANGED=TRUE'
Write-Output 'REQUIRES_SOURCE_AND_RUNTIME_INTEGRATION_BEFORE_ACTIVATION=TRUE'
