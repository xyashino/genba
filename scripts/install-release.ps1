# PowerShell installer for Windows release binaries.
# SHA256SUMS covers the release assets, not this script.
$ErrorActionPreference = 'Stop'

$Releases = 'https://github.com/xyashino/genba/releases'
$DefaultBase = if ($env:GENBA_VERSION) {
  "$Releases/download/$($env:GENBA_VERSION)"
} else {
  "$Releases/latest/download"
}
$BaseUrl = if ($env:GENBA_RELEASE_BASE_URL) {
  $env:GENBA_RELEASE_BASE_URL
} else {
  $DefaultBase
}

$Arch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture
if ($Arch -ne [System.Runtime.InteropServices.Architecture]::X64) {
  throw "unsupported platform: Windows $Arch"
}
$Asset = 'genba-windows-x64.exe'

$BinDir = if ($env:GENBA_INSTALL_DIR) {
  $env:GENBA_INSTALL_DIR
} else {
  $LocalAppData = if ($env:LOCALAPPDATA) {
    $env:LOCALAPPDATA
  } else {
    Join-Path $HOME 'AppData\Local'
  }
  Join-Path $LocalAppData 'genba\bin'
}

$Tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("genba-install-" + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Tmp -Force | Out-Null

try {
  $AssetPath = Join-Path $Tmp $Asset
  $SumsPath = Join-Path $Tmp 'SHA256SUMS'
  Invoke-WebRequest -Uri "$BaseUrl/$Asset" -OutFile $AssetPath -UseBasicParsing
  Invoke-WebRequest -Uri "$BaseUrl/SHA256SUMS" -OutFile $SumsPath -UseBasicParsing

  $EntryLines = @(
    Get-Content -Path $SumsPath | Where-Object {
      $_ -match '^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$' -and $Matches[2] -eq $Asset
    }
  )
  if ($EntryLines.Count -ne 1) {
    throw "SHA256SUMS has no entry for $Asset"
  }

  $null = $EntryLines[0] -match '^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$'
  $ExpectedHash = $Matches[1].ToLowerInvariant()
  $ActualHash = (Get-FileHash -Path $AssetPath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($ActualHash -ne $ExpectedHash) {
    throw 'checksum mismatch, nothing installed'
  }

  New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
  $Target = Join-Path $BinDir 'genba.exe'
  $Staged = "$Target.new"
  Copy-Item -Path $AssetPath -Destination $Staged -Force
  Move-Item -Path $Staged -Destination $Target -Force
  Write-Output "installed $Target"

  $NormalizedBin = [System.IO.Path]::GetFullPath($BinDir).TrimEnd('\')
  $OnPath = ($env:Path -split ';') | Where-Object { $_ -ne '' } | Where-Object {
    [System.IO.Path]::GetFullPath($_).TrimEnd('\').Equals($NormalizedBin, [System.StringComparison]::OrdinalIgnoreCase)
  }
  if (-not $OnPath) {
    Write-Output "add to PATH: `$env:Path = `"$BinDir;`" + `$env:Path"
  }
} finally {
  Remove-Item -Path $Tmp -Recurse -Force -ErrorAction SilentlyContinue
}
