<##
Windows-only, isolated compile of the candidate NextGen C# progress/transport bridge.
Does not change DownloadX Ultimate v0.9 or any Windows/browser settings.
The final WinForms integration still requires explicit source wiring and runtime tests.
##>
[CmdletBinding()]
param([string]$SourceFile=(Join-Path $PSScriptRoot 'NextGenBridgeV6.cs'))
$ErrorActionPreference='Stop'
$compiler='C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe'
if(-not (Test-Path -LiteralPath $compiler -PathType Leaf)){throw 'FRAMEWORK_CSC_COMPILER_MISSING'}
if(-not (Test-Path -LiteralPath $SourceFile -PathType Leaf)){throw 'NEXTGEN_V6_BRIDGE_SOURCE_MISSING'}
$directory=Join-Path ([IO.Path]::GetTempPath()) ('DownloadX-Bridge-Verify-'+[Guid]::NewGuid().ToString('N'))
New-Item -Path $directory -ItemType Directory -ErrorAction Stop|Out-Null
$out=Join-Path $directory 'NextGenBridgeV6.dll'
& $compiler /nologo /target:library '/reference:System.Web.Extensions.dll' ('/out:'+$out) $SourceFile
if($LASTEXITCODE -ne 0){throw 'NEXTGEN_CSHARP_BRIDGE_COMPILE_FAILED'}
if(-not (Test-Path -LiteralPath $out -PathType Leaf)){throw 'NEXTGEN_BRIDGE_OUTPUT_MISSING'}
Write-Output 'NEXTGEN_BRIDGE_CSHARP_COMPILE_PASS'
Write-Output ('ISOLATED_CHECK_OUTPUT='+$out)
Write-Output 'ORIGINAL_DOWNLOADX_DESKTOP_EXE_UNCHANGED=TRUE'
Write-Output 'WINFORMS_WIRING_STILL_REQUIRED=TRUE'
# Deliberately do not delete the verification file: users prefer no deletion.
