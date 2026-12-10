<##
DownloadX NextGen optional Windows startup task.
This script NEVER changes Windows configuration without -Install or -Uninstall.
It is intentionally **at user logon**, not a credentialed Windows service.
The scheduler itself can keep running while its GUI is closed, as long as the
interactive user session remains active. It cannot run after logging off.
##>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$AbsolutePlanJson,
  [switch]$Install,
  [switch]$Uninstall
)
$ErrorActionPreference = 'Stop'
if ($Install -and $Uninstall) { throw 'SELECT_INSTALL_OR_UNINSTALL' }
if (-not [IO.Path]::IsPathRooted($AbsolutePlanJson)) { throw 'SCHEDULE_PLAN_MUST_BE_ABSOLUTE' }
$node = (Get-Command node.exe -ErrorAction Stop).Source
$version = (& $node --version)
if ($LASTEXITCODE -ne 0 -or [int]($version -replace '^v([0-9]+).*$', '$1') -lt 22) {
  throw 'NODE_22_OR_NEWER_REQUIRED'
}
if (-not (Test-Path -LiteralPath $AbsolutePlanJson -PathType Leaf)) {throw 'SCHEDULE_PLAN_NOT_FOUND'}
$script = Join-Path $PSScriptRoot 'run-scheduler.mjs'
if (-not (Test-Path -LiteralPath $script -PathType Leaf)) {throw 'SCHEDULER_SCRIPT_MISSING'}
$taskName = 'DownloadX Ultimate - NextGen Scheduler'
$existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($Uninstall) {
  if (-not $existing) {Write-Output 'NO_DOWNLOADX_TASK_TO_REMOVE';exit 0}
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
  Write-Output 'DOWNLOADX_STARTUP_TASK_REMOVED'
  exit 0
}
if ($existing) {throw 'DOWNLOADX_TASK_ALREADY_EXISTS: inspect before replacing'}
$quoted = ('"' + $script.Replace('"','') + '" "' + $AbsolutePlanJson.Replace('"','') + '"')
$action = New-ScheduledTaskAction -Execute $node -Argument $quoted -WorkingDirectory (Split-Path -Parent $script)
$trigger = New-ScheduledTaskTrigger -AtLogOn -User ([Security.Principal.WindowsIdentity]::GetCurrent().Name)
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 2 -RestartInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
if (-not $Install) {
  Write-Output 'PREVIEW_ONLY_NO_WINDOWS_TASK_CREATED'
  Write-Output ('TASK_NAME=' + $taskName)
  Write-Output ('NODE_PATH=' + $node)
  Write-Output ('PLAN=' + $AbsolutePlanJson)
  Write-Output 'LOGON_ONLY=TRUE (does not run after sign-out)'
  Write-Output 'To install, add -Install explicitly; to remove, add -Uninstall explicitly.'
  exit 0
}
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'Starts DownloadX NextGen download scheduler when current user signs in.' | Out-Null
Write-Output 'DOWNLOADX_STARTUP_TASK_INSTALLED'
Write-Output 'LOGON_ONLY=TRUE'
