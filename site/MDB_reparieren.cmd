<# :
@echo off
rem Batch part: starts PowerShell with the rest of this file and hands over all arguments in MDB_ARGS.
setlocal
set "MDB_SELF=%~f0"
set "MDB_NOPAUSE="
rem "set" would print its own help for "/?", so that argument is translated before it reaches "set".
set "MDB_ARGS=/hilfe"
if "%~1"=="/?" goto :run
set MDB_ARGS=%*
:run
setlocal EnableDelayedExpansion
if defined MDB_ARGS if /i not "!MDB_ARGS:/ohnepause=!"=="!MDB_ARGS!" set "MDB_NOPAUSE=1"
endlocal & set "MDB_NOPAUSE=%MDB_NOPAUSE%"
title Access-Datenbank reparieren
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -Command "iex ([IO.File]::ReadAllText($env:MDB_SELF, [Text.Encoding]::UTF8))"
set "MDB_RC=%ERRORLEVEL%"
if defined MDB_NOPAUSE exit /b %MDB_RC%
echo.
pause
exit /b %MDB_RC%
#>

# Repairs an Access/Jet database that Access can no longer open ("... ist kein Index", compact fails).
# Main path: compact a copy with the Access engine (DAO), which keeps everything, then add the index Id
# the incident program expects. Fallback: rebuild tables, indexes, field properties, relationships and
# queries in a new file (forms, reports, macros and VBA cannot be carried over there).
# Both paths end with a row-by-row hash comparison against the original.
#
# Layout: helpers (log, options, connections) -> checks before copying -> compiled helpers -> repair
# steps -> main flow at the end. Must stay Windows PowerShell 5.1 compatible and keep CRLF line endings.
# scripts/test-script.ps1 parses this file and tests the pure functions (no Access needed).

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }

$logLines = New-Object Collections.Generic.List[string]
$findings = New-Object Collections.Generic.List[object]

# --- output and log -----------------------------------------------------------------------------

# Every console line also goes into the log file that is saved next to the result.
function Write-Step([string]$Symbol, [string]$Text, [ConsoleColor]$Color = 'Gray') {
  $time = Get-Date
  Write-Host ("  {0:HH:mm:ss} " -f $time) -ForegroundColor DarkGray -NoNewline
  Write-Host ("{0} " -f $Symbol) -ForegroundColor $Color -NoNewline
  Write-Host $Text
  $script:logLines.Add(("{0:yyyy-MM-dd HH:mm:ss} {1} {2}" -f $time, $Symbol, $Text))
}

function Write-Detail([string]$Text, [ConsoleColor]$Color = 'DarkGray') {
  Write-Host ("             {0}" -f $Text) -ForegroundColor $Color
  $script:logLines.Add(("                      {0}" -f $Text))
}

# Problems found on the way: shown at once and repeated in the summary at the end.
function Add-Finding([ValidateSet('Warning', 'Error')][string]$Level, [string]$Text, [switch]$Silent) {
  if (-not $Silent) {
    if ($Level -eq 'Error') { Write-Step '✕' $Text Red } else { Write-Step '⚠' $Text Yellow }
  }
  $script:findings.Add([pscustomobject]@{ Level = $Level; Text = $Text })
}

# Stops the run after the reason was already reported as a finding, so the summary does not repeat it.
$stopReported = $false
function Stop-Run([string]$Message) {
  $script:stopReported = $true
  throw $Message
}

function Format-Duration([TimeSpan]$Duration) {
  if ($Duration.TotalSeconds -lt 60) { return ('{0:0.0} s' -f $Duration.TotalSeconds) }
  return ('{0}:{1:00} min' -f [int][Math]::Floor($Duration.TotalMinutes), $Duration.Seconds)
}

function Format-Size([double]$Bytes) {
  if ($Bytes -ge 1GB) { return ('{0:N2} GB' -f ($Bytes / 1GB)) }
  return ('{0:N1} MB' -f ($Bytes / 1MB))
}

function Invoke-Step([string]$Label, [scriptblock]$Action) {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  Write-Step '▶' $Label Cyan
  try {
    $detail = & $Action
  } catch {
    Write-Step '✕' ("{0}  fehlgeschlagen nach {1}" -f $Label, (Format-Duration $watch.Elapsed)) Red
    throw
  }
  Write-Step '✓' ("{0}  {1}  ({2})" -f $Label, $detail, (Format-Duration $watch.Elapsed)) Green
}

function Save-Log([string]$Path) {
  try { [IO.File]::WriteAllLines($Path, $script:logLines, (New-Object Text.UTF8Encoding $true)); return $true } catch { return $false }
}

# --- options ------------------------------------------------------------------------------------

function Show-Help {
  $text = @'
  Aufruf:  MDB_reparieren.cmd [Datei …] [Schalter …]

  Ohne Schalter zeigt das Skript ein Startmenü: reparieren, nur prüfen oder alle Datenbanken im
  Ordner reparieren. Mehrere Dateien lassen sich auf das Skript ziehen oder nacheinander angeben,
  jede läuft für sich mit eigenem Protokoll, am Ende steht eine Übersicht.

  /pruefen           Nur prüfen: alles lesen und testweise komprimieren, nichts reparieren.
                     Es entsteht nur <Name>_pruefung.log.
  /notfall           Notfallweg erzwingen: Tabellen neu aufbauen statt komprimieren.
  /ohneindex         Den Index Id für STOERUNG nicht anlegen.
  /ziel:<Ordner>     Ergebnis und Protokoll in diesen Ordner statt neben das Original.
  /kennwort:<Wort>   Kennwort der Datenbank (für alle angegebenen Dateien). Steht nie im Protokoll,
                     aber im Klartext in der Prozessliste. Besser weglassen: das Skript fragt dann
                     bei einer geschützten Datei verdeckt danach.
  /ohnepause         Keine Rückfragen und am Ende keine Pause (für Automatisierung).
  /?                 Diese Hilfe.

  Werte mit Leer- oder Sonderzeichen in Anführungszeichen setzen: /ziel:"D:\Repariert neu"
  Rückgabewert: 0 = fertig, 1 = abgebrochen oder fehlgeschlagen, 2 = Prüfung hat Fehler gefunden.

  Beispiele:
    MDB_reparieren.cmd "D:\Daten\STOER2000.mdb" /pruefen
    MDB_reparieren.cmd STOER2000.mdb /ziel:D:\Repariert /ohnepause
'@
  Write-Host $text
}

# Splits the raw argument string the way users expect from cmd: blanks separate, double quotes group
# and are removed (also inside a token, e.g. /ziel:"D:\a b"). Backslashes stay literal, so "D:\x\" works.
function Split-ArgumentString([string]$Text) {
  $tokens = New-Object Collections.Generic.List[string]
  $current = New-Object Text.StringBuilder
  $inQuotes = $false
  $hasToken = $false
  if ($Text) {
    foreach ($char in $Text.ToCharArray()) {
      if ($char -eq [char]'"') { $inQuotes = -not $inQuotes; $hasToken = $true; continue }
      if (-not $inQuotes -and [char]::IsWhiteSpace($char)) {
        if ($hasToken) { $tokens.Add($current.ToString()); [void]$current.Clear(); $hasToken = $false }
        continue
      }
      [void]$current.Append($char)
      $hasToken = $true
    }
  }
  if ($hasToken) { $tokens.Add($current.ToString()) }
  return [string[]]$tokens.ToArray()
}

# Turns argument tokens into the option object. Pure (no I/O), tested by scripts/test-script.ps1.
# Switches start with "/", everything else counts as (part of) the database path.
function ConvertFrom-Arguments([string[]]$Tokens) {
  $options = [pscustomobject]@{
    Paths = @(); CheckOnly = $false; ForceRebuild = $false; SkipIndexFix = $false; TargetFolder = ''
    Password = ''; NoPause = $false; Help = $false; HasSwitches = $false; Errors = @()
  }
  foreach ($token in $Tokens) {
    if (-not $token.StartsWith('/')) { $options.Paths += $token; continue }
    $options.HasSwitches = $true
    $name = $token.Substring(1)
    $value = $null
    $colon = $name.IndexOf(':')
    if ($colon -ge 0) { $value = $name.Substring($colon + 1); $name = $name.Substring(0, $colon) }
    $name = $name.ToLowerInvariant()
    if ($name -in 'ziel', 'kennwort') {
      if (-not $value) { $options.Errors += "Schalter /$name braucht einen Wert, z. B. /${name}:…"; continue }
      if ($name -eq 'ziel') { $options.TargetFolder = $value } else { $options.Password = $value }
      continue
    }
    if ($null -ne $value) { $options.Errors += "Schalter /$name hat keinen Wert."; continue }
    switch ($name) {
      { $_ -in 'pruefen', 'prüfen' } { $options.CheckOnly = $true; break }
      'notfall' { $options.ForceRebuild = $true; break }
      'ohneindex' { $options.SkipIndexFix = $true; break }
      'ohnepause' { $options.NoPause = $true; break }
      { $_ -in '?', 'hilfe', 'h', 'help' } { $options.Help = $true; break }
      default { $options.Errors += "Unbekannter Schalter: $token" }
    }
  }
  return $options
}

function Get-ModeName($Options) {
  if ($Options.CheckOnly) { return 'nur prüfen' }
  if ($Options.ForceRebuild) { return 'reparieren, Notfallweg erzwungen' }
  return 'reparieren'
}

# Lines describing the chosen options for console and log. Never contains the password itself.
function Get-OptionsSummary($Options, [bool]$HasPassword) {
  $lines = @("Modus: $(Get-ModeName $Options)")
  if ($Options.SkipIndexFix) { $lines += 'Index Id für STOERUNG: wird nicht angelegt (/ohneindex)' }
  if ($Options.TargetFolder) { $lines += "Zielordner: $($Options.TargetFolder)" }
  if ($HasPassword) { $lines += 'Kennwort: angegeben (wird nicht protokolliert)' }
  if ($Options.NoPause) { $lines += 'Ohne Rückfragen und Pause (/ohnepause)' }
  return $lines
}

# Start menu, asked only when the script was started without switches and with a terminal.
# Returns $true for "all databases in the folder" (only offered when no file was handed over).
function Read-StartMenu($Options, [bool]$FilesGiven) {
  while ($true) {
    Write-Host ''
    Write-Host '  Was soll passieren?'
    Write-Host '    [1] Reparieren (Enter)'
    Write-Host '    [2] Nur prüfen (nichts wird repariert, es entsteht nur ein Protokoll)'
    if (-not $FilesGiven) { Write-Host '    [3] Alle Datenbanken im Ordner reparieren' }
    Write-Host '    [O] Weitere Optionen (Zielordner, Notfallweg, Index-Korrektur)'
    $answer = ([string](Read-Host '  Auswahl')).Trim().ToUpperInvariant()
    if ($answer -in '', '1') { return $false }
    if ($answer -eq '2') { $Options.CheckOnly = $true; return $false }
    if ($answer -eq '3' -and -not $FilesGiven) { return $true }
    if ($answer -eq 'O') { Read-MoreOptions $Options; continue }
    Write-Host '  Ungültige Eingabe.' -ForegroundColor Yellow
  }
}

function Read-MoreOptions($Options) {
  $current = if ($Options.TargetFolder) { $Options.TargetFolder } else { 'neben dem Original' }
  $folder = ([string](Read-Host "  Zielordner (Enter = $current, Ordner auch hineinziehen)")).Trim().Trim('"')
  if ($folder) { $Options.TargetFolder = $folder }
  $rebuild = ([string](Read-Host '  Notfallweg erzwingen, Tabellen neu aufbauen statt komprimieren? (Enter = nein, J = ja)')).Trim().ToUpperInvariant()
  $Options.ForceRebuild = ($rebuild -in 'J', 'JA')
  $index = ([string](Read-Host '  Index Id für STOERUNG anlegen, falls er fehlt? (Enter = ja, N = nein)')).Trim().ToUpperInvariant()
  $Options.SkipIndexFix = ($index -eq 'N')
  Write-Host ("  Optionen: {0}" -f ((Get-OptionsSummary $Options $false) -join ' · ')) -ForegroundColor DarkGray
}

function Read-Password {
  $secure = Read-Host '  Kennwort der Datenbank (Enter = abbrechen)' -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

# --- files and drivers --------------------------------------------------------------------------

# ACE comes with Access/Office or the free "Access Database Engine". Jet 4.0 is part of every Windows,
# but only 32-bit and only for .mdb.
function Get-DatabaseProvider {
  foreach ($name in 'Microsoft.ACE.OLEDB.16.0', 'Microsoft.ACE.OLEDB.12.0', 'Microsoft.Jet.OLEDB.4.0') {
    # The name can be registered while the driver only exists for the other bitness, so really load it.
    try {
      $providerType = [Type]::GetTypeFromProgID($name)
      if ($providerType) {
        [Runtime.InteropServices.Marshal]::ReleaseComObject([Activator]::CreateInstance($providerType)) | Out-Null
        return $name
      }
    } catch { }
  }
  return $null
}

# Resolves the paths given as arguments. An unquoted path with blanks arrives as several tokens, so the
# tokens that match no file are tried joined as a last resort. Found: full paths, Missing: what stayed unknown.
function Resolve-GivenPaths([string[]]$Tokens) {
  $result = [pscustomobject]@{ Found = @(); Missing = @() }
  $unresolved = @()
  foreach ($token in $Tokens) {
    if (Test-Path -LiteralPath $token -PathType Leaf) { $result.Found += (Resolve-Path -LiteralPath $token).ProviderPath }
    else { $unresolved += $token }
  }
  $joined = $unresolved -join ' '
  if ($unresolved.Count -gt 1 -and (Test-Path -LiteralPath $joined -PathType Leaf)) {
    $result.Found += (Resolve-Path -LiteralPath $joined).ProviderPath
    return $result
  }
  $result.Missing = $unresolved
  return $result
}

function Get-FolderDatabases([string]$Folder) {
  return @(Get-ChildItem -LiteralPath $Folder -File | Where-Object { $_.Extension -in '.mdb', '.accdb' -and $_.BaseName -notmatch '_repariert' } | Sort-Object Name)
}

# The databases to process: given as arguments, all of the script's folder, or one picked from a list.
# Returns Paths (empty = cancelled) and Missing (given but not found).
function Select-SourceFiles($Options, [bool]$Interactive, [bool]$AllInFolder) {
  $selection = [pscustomobject]@{ Paths = @(); Missing = @() }
  $folder = Split-Path -Parent $env:MDB_SELF
  if (-not $AllInFolder -and @($Options.Paths).Count -gt 0) {
    $given = Resolve-GivenPaths $Options.Paths
    foreach ($name in $given.Missing) { Write-Host "  Datei nicht gefunden: $name" -ForegroundColor Yellow }
    $selection.Missing = @($given.Missing)
    if (@($given.Found).Count -gt 0) { $selection.Paths = @($given.Found); return $selection }
    if (-not $Interactive) { return $selection }
  } elseif (-not $AllInFolder -and -not $Interactive) {
    throw 'Keine Datei angegeben. Mit /ohnepause muss die Datenbank als Argument übergeben werden.'
  }
  $candidates = @(Get-FolderDatabases $folder)
  Write-Host "Datenbanken in $folder`n"
  for ($index = 0; $index -lt $candidates.Count; $index++) {
    Write-Host ("  [{0}] {1}  ({2:N1} MB, {3:dd.MM.yyyy HH:mm})" -f ($index + 1), $candidates[$index].Name, ($candidates[$index].Length / 1MB), $candidates[$index].LastWriteTime)
  }
  if ($candidates.Count -eq 0) { Write-Host '  (keine .mdb/.accdb in diesem Ordner)' }
  Write-Host ''
  if ($AllInFolder) { $selection.Paths = @($candidates | ForEach-Object { $_.FullName }); return $selection }
  $prompt = if ($candidates.Count -eq 1) { 'Enter = [1] wählen, oder andere Datei hier hineinziehen' } else { 'Nummer eingeben oder Datei hier hineinziehen (leer = abbrechen)' }
  while ($true) {
    $answer = ([string](Read-Host $prompt)).Trim().Trim('"')
    if (-not $answer -and $candidates.Count -eq 1) { $selection.Paths = @($candidates[0].FullName); return $selection }
    if (-not $answer) { return $selection }
    if ($answer -match '^\d+$' -and [int]$answer -ge 1 -and [int]$answer -le $candidates.Count) { $selection.Paths = @($candidates[[int]$answer - 1].FullName); return $selection }
    if (Test-Path -LiteralPath $answer -PathType Leaf) { $selection.Paths = @((Resolve-Path -LiteralPath $answer).ProviderPath); return $selection }
    Write-Host '  Ungültige Eingabe.' -ForegroundColor Yellow
  }
}

# First free "<Folder>\<BaseName><Suffix><Extension>", counting up: _repariert, _repariert_2, _repariert_3 …
function Get-FreeTargetPath([string]$Folder, [string]$BaseName, [string]$Suffix, [string]$Extension) {
  $target = Join-Path $Folder "$BaseName$Suffix$Extension"
  $counter = 1
  while (Test-Path -LiteralPath $target) {
    $counter++
    $target = Join-Path $Folder "$BaseName${Suffix}_$counter$Extension"
  }
  return $target
}

# The output folder (/ziel or next to the original); relative paths count from the database's folder.
function Resolve-OutputFolder([string]$SourcePath, [string]$TargetFolder) {
  $sourceFolder = Split-Path -Parent $SourcePath
  if (-not $TargetFolder) { return $sourceFolder }
  return [IO.Path]::GetFullPath([IO.Path]::Combine($sourceFolder, $TargetFolder))
}

# --- connections --------------------------------------------------------------------------------

# Quotes a connection string value only when OLE DB needs it: a ";", a leading quote or outer blanks.
# Plain paths stay exactly as before, so nothing changes for the usual case.
function ConvertTo-ConnectionValue([string]$Value) {
  if ($Value -notmatch ';' -and $Value -notmatch '^[''"]' -and $Value -eq $Value.Trim()) { return $Value }
  if ($Value -notmatch '"') { return '"' + $Value + '"' }
  if ($Value -notmatch "'") { return "'" + $Value + "'" }
  return '"' + ($Value -replace '"', '""') + '"'
}

function Get-ConnectionString([string]$Provider, [string]$Path, [switch]$ReadOnly, [string]$Password) {
  $text = "Provider=$Provider;Data Source=$(ConvertTo-ConnectionValue $Path)"
  if ($ReadOnly) { $text += ';Mode=Read' }
  if ($Password) { $text += ";Jet OLEDB:Database Password=$(ConvertTo-ConnectionValue $Password)" }
  return $text
}

# DAO takes the password as ";pwd=…" (OpenDatabase connect, CompactDatabase source locale).
# DAO cannot escape ";" there, so such passwords only work for the OLE DB parts.
function Get-DaoConnect([string]$Password) {
  if ($Password) { return ";pwd=$Password" }
  return ''
}

function Open-Connection([string]$Provider, [string]$Path, [switch]$ReadOnly, [string]$Password) {
  $connection = New-Object -ComObject ADODB.Connection
  $connection.Open((Get-ConnectionString $Provider $Path -ReadOnly:$ReadOnly -Password $Password))
  return $connection
}

function Open-NetConnection([string]$Provider, [string]$Path, [switch]$ReadOnly, [string]$Password) {
  $connection = New-Object Data.OleDb.OleDbConnection (Get-ConnectionString $Provider $Path -ReadOnly:$ReadOnly -Password $Password)
  $connection.Open()
  return $connection
}

function Close-Quietly($Connection) {
  if ($Connection) { try { $Connection.Close() } catch { } }
}

function Test-PasswordError([string]$Message) {
  return ($Message -match 'Kennwort|Passwort|password')
}

# Explains the typical open errors in plain German; empty when there is nothing to add.
function Get-OpenErrorHint([string]$Message, [bool]$PasswordGiven) {
  if (Test-PasswordError $Message) {
    if ($PasswordGiven) { return 'Das angegebene Kennwort stimmt nicht.' }
    return 'Datenbank hat ein Kennwort, /kennwort:… angeben.'
  }
  if ($Message -match 'Arbeitsgruppeninformationsdatei|workgroup information') {
    return 'Die Datei nutzt Benutzerebenen-Sicherheit (Arbeitsgruppendatei .mdw), das unterstützt das Skript nicht.'
  }
  if ($Message -match 'Datenbankformat|database format') {
    return 'Format nicht erkannt: Die Datei ist stark beschädigt oder braucht einen neueren Access-Treiber.'
  }
  return ''
}

function Invoke-NetScalar($Connection, [string]$Sql) {
  $command = $Connection.CreateCommand()
  $command.CommandText = $Sql
  return $command.ExecuteScalar()
}

# --- checks before anything is copied -----------------------------------------------------------

# Reads the Jet/ACE header: bytes 4..18 hold "Standard Jet DB" or "Standard ACE DB", byte 0x14 the
# engine version (0 = Jet 3 with 2048-byte pages, everything newer uses 4096-byte pages).
# Pure (bytes and length in, object out), tested by scripts/test-script.ps1.
function ConvertFrom-DatabaseHeader([byte[]]$Bytes, [long]$Length) {
  $header = [pscustomobject]@{ Valid = $false; Engine = ''; Version = -1; Format = 'unbekannt'; PageSize = 4096; IsAce = $false; Truncated = $false; Length = $Length }
  if ($null -eq $Bytes -or $Bytes.Length -lt 0x15) { return $header }
  $signature = [Text.Encoding]::ASCII.GetString($Bytes, 4, 15)
  if ($signature -eq 'Standard Jet DB') { $header.Engine = 'Jet' }
  elseif ($signature -eq 'Standard ACE DB') { $header.Engine = 'ACE' }
  else { return $header }
  $header.Valid = $true
  $header.IsAce = ($header.Engine -eq 'ACE')
  $header.Version = [int]$Bytes[0x14]
  $header.Format = switch ($header.Version) {
    0 { 'Jet 3 (Access 97)' }
    1 { 'Jet 4 (Access 2000–2003)' }
    2 { 'ACE 12 (Access 2007)' }
    3 { 'ACE 14 (Access 2010)' }
    4 { 'ACE 15 (Access 2013)' }
    5 { 'ACE 16 (Access 2016 oder neuer)' }
    default { '{0}, Version 0x{1:X2}' -f $header.Engine, $header.Version }
  }
  if ($header.Version -eq 0) { $header.PageSize = 2048 }
  $header.Truncated = ($Length % $header.PageSize) -ne 0
  return $header
}

# Hint when extension and header format do not fit together (both still work with the right driver).
function Get-ExtensionHint($Header, [string]$Extension) {
  if (-not $Header.Valid) { return '' }
  if ($Header.IsAce -and $Extension -eq '.mdb') { return 'Access-2007-Format (ACE) mit Endung .mdb: läuft, braucht aber den ACE-Treiber, Jet 4 von Windows reicht nicht.' }
  if (-not $Header.IsAce -and $Extension -eq '.accdb') { return 'Altes Jet-Format mit Endung .accdb: ungewöhnlich, wird wie eine .mdb behandelt.' }
  return ''
}

function Read-FileStart([string]$Path, [int]$Count) {
  $stream = New-Object IO.FileStream $Path, ([IO.FileMode]::Open), ([IO.FileAccess]::Read), ([IO.FileShare]'ReadWrite, Delete')
  try {
    $buffer = New-Object byte[] $Count
    $read = $stream.Read($buffer, 0, $Count)
    if ($read -lt $Count) { $buffer = $buffer[0..([Math]::Max(0, $read - 1))] }
    return ,$buffer
  } finally { $stream.Dispose() }
}

# Read access, header, format, size limit and truncation. Returns the header or $null when hopeless.
function Test-SourceFile($Run) {
  $info = Get-Item -LiteralPath $Run.SourcePath
  if ($info.IsReadOnly) { Add-Finding Warning 'Das Original ist schreibgeschützt. Harmlos, es wird ohnehin nur gelesen.' }
  try {
    $bytes = Read-FileStart $Run.SourcePath 64
  } catch {
    Add-Finding Error "Die Datei lässt sich nicht lesen: $($_.Exception.Message)"
    return $null
  }
  $header = ConvertFrom-DatabaseHeader $bytes $info.Length
  if (-not $header.Valid) {
    Add-Finding Error 'Kein Access-Dateikopf ("Standard Jet DB"/"Standard ACE DB"): keine Access-Datenbank, oder der Anfang der Datei ist zerstört. Dann hilft nur eine Sicherung.'
    return $null
  }
  Write-Detail ('Format: {0}, Seitengröße {1} Byte' -f $header.Format, $header.PageSize)
  $hint = Get-ExtensionHint $header ([IO.Path]::GetExtension($Run.SourcePath).ToLowerInvariant())
  if ($hint) { Write-Detail $hint }
  if ($header.Length -gt 2GB) {
    Add-Finding Error ('Datei ist {0} groß, Access kann höchstens 2 GB. Die Engine öffnet sie nicht mehr.' -f (Format-Size $header.Length))
    return $null
  }
  if ($header.Length -ge 1.8GB) { Add-Finding Warning ('Datei ist {0} groß, nah an der Grenze von 2 GB. Komprimieren oder Daten auslagern.' -f (Format-Size $header.Length)) }
  if ($header.Truncated) {
    Add-Finding Warning ('Dateilänge ({0:N0} Byte) ist kein Vielfaches der Seitengröße {1}: Die Datei ist vermutlich abgeschnitten (Abbruch beim Kopieren oder Speichern). Es können Daten fehlen.' -f $header.Length, $header.PageSize)
  }
  return $header
}

# A .ldb/.laccdb next to the database means it is open (or Access crashed). Returns $false to cancel.
function Test-LockFile($Run) {
  $base = Join-Path (Split-Path -Parent $Run.SourcePath) ([IO.Path]::GetFileNameWithoutExtension($Run.SourcePath))
  $lockFiles = @('.ldb', '.laccdb' | ForEach-Object { "$base$_" } | Where-Object { Test-Path -LiteralPath $_ })
  if ($lockFiles.Count -eq 0) { return $true }
  $lockInfo = Get-Item -LiteralPath $lockFiles[0]
  if (Test-FileInUse $Run.SourcePath) {
    Add-Finding Warning ('Sperrdatei {0} vorhanden und die Datei ist geöffnet: Jemand arbeitet gerade damit. Die Kopie ist ein Schnappschuss, spätere Einträge fehlen.' -f $lockInfo.Name)
  } else {
    Add-Finding Warning ('Sperrdatei {0} vom {1:dd.MM.yyyy HH:mm} vorhanden, die Datei ist aber nicht geöffnet: vermutlich übrig nach einem Absturz.' -f $lockInfo.Name, $lockInfo.LastWriteTime)
  }
  if ($Run.Options.CheckOnly -or -not $Run.Interactive) { return $true }
  while ($true) {
    $answer = ([string](Read-Host '  [W]arten bis die Datei frei ist, [T]rotzdem (Schnappschuss) oder [A]bbrechen (Enter = Abbrechen)')).Trim().ToUpperInvariant()
    if ($answer -in 'T', 'TROTZDEM') { return $true }
    if ($answer -in '', 'A', 'ABBRECHEN') { return $false }
    if ($answer -in 'W', 'WARTEN') { return (Wait-LockFileGone $lockFiles[0]) }
  }
}

# Waits until the lock file is gone (checked every 3 s); Enter or 2 minutes end the wait. $true = file is free.
function Wait-LockFileGone([string]$LockFile) {
  Write-Host '  Warte auf das Ende der Sperre (Prüfung alle 3 s, Enter oder 2 min = abbrechen) …' -ForegroundColor DarkGray
  $deadline = (Get-Date).AddMinutes(2)
  while ((Get-Date) -lt $deadline) {
    if (-not (Test-Path -LiteralPath $LockFile)) { Write-Detail 'Die Sperrdatei ist weg.'; return $true }
    for ($tick = 0; $tick -lt 15; $tick++) {
      try { if ([Console]::KeyAvailable -and [Console]::ReadKey($true).Key -eq 'Enter') { Write-Detail 'Warten abgebrochen'; return $false } } catch { }
      Start-Sleep -Milliseconds 200
    }
  }
  Write-Detail 'Die Sperrdatei ist nach 2 Minuten noch da.'
  return $false
}

# Jet opens shared; a handle that refuses exclusive access means another program holds the file.
function Test-FileInUse([string]$Path) {
  try {
    $stream = New-Object IO.FileStream $Path, ([IO.FileMode]::Open), ([IO.FileAccess]::Read), ([IO.FileShare]::None)
    $stream.Dispose()
    return $false
  } catch [IO.IOException] {
    return $true
  } catch {
    return $false
  }
}

function Test-FolderWritable([string]$Folder) {
  try {
    $probe = Join-Path $Folder ('.schreibtest_' + [Guid]::NewGuid().ToString('N'))
    [IO.File]::WriteAllText($probe, '')
    [IO.File]::Delete($probe)
    return $true
  } catch { return $false }
}

function Get-FreeSpace([string]$Path) {
  try {
    $root = [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($Path))
    if ($root -like '\\*') { return $null }
    $drive = New-Object IO.DriveInfo $root
    return [pscustomobject]@{ Root = $drive.Name; Free = [long]$drive.AvailableFreeSpace }
  } catch { return $null }
}

# %TEMP% holds up to three copies (work copy, compact source, result); the output folder one result.
# Returns $false when there is clearly not enough room.
function Test-FreeSpace($Run, [long]$FileSize) {
  $needs = @{}
  $temp = Get-FreeSpace $env:TEMP
  if ($temp) { $needs[$temp.Root] = [pscustomobject]@{ Free = $temp.Free; Need = 3 * $FileSize; Label = "%TEMP% ($($temp.Root))" } }
  if (-not $Run.Options.CheckOnly) {
    $output = Get-FreeSpace $Run.OutputFolder
    if ($output) {
      $need = [long](1.5 * $FileSize)
      if ($needs.ContainsKey($output.Root)) { $needs[$output.Root].Need += $need; $needs[$output.Root].Label += ' und Zielordner' }
      else { $needs[$output.Root] = [pscustomobject]@{ Free = $output.Free; Need = $need; Label = "Zielordner ($($output.Root))" } }
    } else { Write-Detail 'Freier Platz im Zielordner nicht ermittelbar (Netzwerkpfad), wird nicht geprüft.' }
  }
  $ok = $true
  foreach ($entry in $needs.Values) {
    if ($entry.Free -lt $entry.Need) {
      Add-Finding Error ('Zu wenig Platz auf {0}: frei {1}, nötig etwa {2}.' -f $entry.Label, (Format-Size $entry.Free), (Format-Size $entry.Need))
      $ok = $false
    } else {
      Write-Detail ('Freier Platz auf {0}: {1} (nötig etwa {2})' -f $entry.Label, (Format-Size $entry.Free), (Format-Size $entry.Need))
    }
  }
  return $ok
}

# All checks before the copy. Throws when the run cannot or should not go on.
function Invoke-PreChecks($Run) {
  $header = Test-SourceFile $Run
  if (-not $header) { Stop-Run 'Die Datei kann nicht verarbeitet werden, siehe oben.' }
  $Run.Header = $header
  if ($Run.Provider -like 'Microsoft.Jet.*' -and ($header.IsAce -or [IO.Path]::GetExtension($Run.SourcePath) -eq '.accdb')) {
    throw 'Dieses Format braucht Access oder die "Microsoft Access Database Engine", der Windows-eigene Treiber kann nur das alte .mdb-Format.'
  }
  if (-not (Test-LockFile $Run)) { throw 'Abgebrochen, die Datenbank ist evtl. noch geöffnet.' }
  if (-not (Test-FolderWritable $Run.OutputFolder)) {
    throw "Im Zielordner darf nicht geschrieben werden: $($Run.OutputFolder). Mit /ziel:<Ordner> einen beschreibbaren Ordner angeben."
  }
  if (-not (Test-FreeSpace $Run $header.Length)) { Stop-Run 'Zu wenig Speicherplatz, siehe oben.' }
}

# --- reading the database -----------------------------------------------------------------------

function Get-TableNames($Connection) {
  $names = @()
  $schema = $Connection.OpenSchema(20)
  while (-not $schema.EOF) {
    if ($schema.Fields.Item('TABLE_TYPE').Value -eq 'TABLE') { $names += [string]$schema.Fields.Item('TABLE_NAME').Value }
    $schema.MoveNext()
  }
  $schema.Close()
  return ($names | Sort-Object)
}

# Any table, including system tables (used for MSysCompactError, which Access leaves after a lossy compact).
function Test-TableExists($Connection, [string]$Name) {
  $found = $false
  $schema = $Connection.OpenSchema(20)
  while (-not $schema.EOF) {
    if ([string]$schema.Fields.Item('TABLE_NAME').Value -eq $Name) { $found = $true }
    $schema.MoveNext()
  }
  $schema.Close()
  return $found
}

# Linked tables (other Access files, ODBC) hold no data of their own; they are reported but not copied or checked.
function Get-LinkedTables($Connection) {
  $linked = @()
  $schema = $Connection.OpenSchema(20)
  while (-not $schema.EOF) {
    $type = [string]$schema.Fields.Item('TABLE_TYPE').Value
    if ($type -in 'LINK', 'PASS-THROUGH') { $linked += [pscustomobject]@{ Name = [string]$schema.Fields.Item('TABLE_NAME').Value; Type = $type } }
    $schema.MoveNext()
  }
  $schema.Close()
  return ($linked | Sort-Object Name)
}

function Get-QueryCount($Connection) {
  $count = 0
  $schema = $Connection.OpenSchema(20)
  while (-not $schema.EOF) {
    if ($schema.Fields.Item('TABLE_TYPE').Value -eq 'VIEW') { $count++ }
    $schema.MoveNext()
  }
  $schema.Close()
  $procedures = $Connection.OpenSchema(16)
  while (-not $procedures.EOF) { $count++; $procedures.MoveNext() }
  $procedures.Close()
  return $count
}

function Get-Indexes($Connection) {
  $indexes = @()
  $schema = $Connection.OpenSchema(12)
  while (-not $schema.EOF) {
    $indexes += [pscustomobject]@{
      Table    = [string]$schema.Fields.Item('TABLE_NAME').Value
      Name     = [string]$schema.Fields.Item('INDEX_NAME').Value
      Column   = [string]$schema.Fields.Item('COLUMN_NAME').Value
      Unique   = [bool]$schema.Fields.Item('UNIQUE').Value
      Primary  = [bool]$schema.Fields.Item('PRIMARY_KEY').Value
      Position = [int]$schema.Fields.Item('ORDINAL_POSITION').Value
    }
    $schema.MoveNext()
  }
  $schema.Close()
  return $indexes
}

function Get-ColumnNames($NetConnection, [string]$TableName) {
  $command = $NetConnection.CreateCommand()
  $command.CommandText = "SELECT * FROM [$TableName] WHERE 1=0"
  $reader = $command.ExecuteReader()
  try { return @(for ($column = 0; $column -lt $reader.FieldCount; $column++) { $reader.GetName($column) }) }
  finally { $reader.Close() }
}

function Test-AutoIncrement($Field) {
  try { return [bool]$Field.Properties.Item('ISAUTOINCREMENT').Value } catch { return $false }
}

function Get-AutoNumberColumns($AdoConnection, [string]$TableName) {
  $schemaSet = New-Object -ComObject ADODB.Recordset
  $schemaSet.Open("SELECT * FROM [$TableName] WHERE 1=0", $AdoConnection, 0, 1)
  try {
    return @(for ($column = 0; $column -lt $schemaSet.Fields.Count; $column++) {
      $field = $schemaSet.Fields.Item($column)
      if (Test-AutoIncrement $field) { [string]$field.Name }
    })
  } finally { $schemaSet.Close() }
}

# Repeated AutoNumber values usually mean a broken primary key index. Returns at most Limit + 1 entries,
# so the caller can tell "more than Limit".
function Get-DuplicateValues($NetConnection, [string]$TableName, [string]$ColumnName, [int]$Limit = 5) {
  $command = $NetConnection.CreateCommand()
  $command.CommandText = "SELECT TOP $($Limit + 1) [$ColumnName], COUNT(*) FROM [$TableName] GROUP BY [$ColumnName] HAVING COUNT(*) > 1"
  $reader = $command.ExecuteReader()
  $values = @()
  try {
    while ($reader.Read()) { $values += ('{0} ({1}×)' -f $reader.GetValue(0), $reader.GetValue(1)) }
  } finally { $reader.Close() }
  return $values
}

function Get-ColumnDefinition($Field) {
  if (Test-AutoIncrement $Field) { return "[$($Field.Name)] COUNTER" }
  $typeName = switch ([int]$Field.Type) {
    202 { "TEXT($([Math]::Max(1, [Math]::Min(255, $Field.DefinedSize))))" }
    130 { "TEXT($([Math]::Max(1, [Math]::Min(255, $Field.DefinedSize))))" }
    203 { 'MEMO' }
    205 { 'LONGBINARY' }
    204 { "BINARY($([Math]::Max(1, [Math]::Min(255, $Field.DefinedSize))))" }
    128 { "BINARY($([Math]::Max(1, [Math]::Min(255, $Field.DefinedSize))))" }
    7   { 'DATETIME' }
    135 { 'DATETIME' }
    11  { 'YESNO' }
    17  { 'BYTE' }
    2   { 'SHORT' }
    3   { 'LONG' }
    4   { 'REAL' }
    5   { 'DOUBLE' }
    6   { 'CURRENCY' }
    72  { 'GUID' }
    131 { "DECIMAL($($Field.Precision),$($Field.NumericScale))" }
    default { $null }
  }
  if ($null -eq $typeName) { return $null }
  return "[$($Field.Name)] $typeName"
}

# Columns of a table as the rebuild path creates them. A column whose ADO type has no Jet equivalent
# (e.g. attachment or multi-value fields in .accdb) is left out and listed in Skipped.
function Get-ColumnPlan($SchemaConnection, [string]$TableName) {
  $plan = [pscustomobject]@{ Names = @(); Types = @(); Sizes = @(); Precisions = @(); Scales = @(); Definitions = @(); Skipped = @() }
  $schemaSet = New-Object -ComObject ADODB.Recordset
  $schemaSet.Open("SELECT * FROM [$TableName] WHERE 1=0", $SchemaConnection, 0, 1)
  try {
    for ($column = 0; $column -lt $schemaSet.Fields.Count; $column++) {
      $field = $schemaSet.Fields.Item($column)
      $definition = Get-ColumnDefinition $field
      if (-not $definition) { $plan.Skipped += [pscustomobject]@{ Table = $TableName; Column = [string]$field.Name; Type = [int]$field.Type }; continue }
      $plan.Definitions += $definition
      $plan.Names += [string]$field.Name
      $plan.Types += [int]$field.Type
      $plan.Sizes += $(if ([int]$field.Type -in 202, 130, 204, 128) { [int]$field.DefinedSize } else { 0 })
      $plan.Precisions += [byte]$field.Precision
      $plan.Scales += [byte]$field.NumericScale
    }
  } finally { $schemaSet.Close() }
  return $plan
}

# --- compiled helpers ---------------------------------------------------------------------------

# Hot loops (row copy, row hashing) run as compiled C#: PowerShell itself is too slow to hand over
# 72 values per row. The C# compiler ships with Windows (.NET Framework), nothing to install.
# If compiling is blocked (e.g. locked-down PCs), the slower PowerShell fallback below is used.
$compiledHelpers = $true
$compileError = ''
try {
Add-Type -ReferencedAssemblies System.Data -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Data.OleDb;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;

public sealed class MdbRowCopier : IDisposable {
  private readonly OleDbConnection target;
  private readonly OleDbDataReader reader;
  private readonly OleDbCommand insert;
  private readonly object[] values;

  public MdbRowCopier(OleDbConnection source, OleDbConnection target, string table, string[] columns, int[] types, int[] sizes, byte[] precisions, byte[] scales) {
    this.target = target;
    OleDbCommand select = source.CreateCommand();
    select.CommandText = "SELECT * FROM [" + table + "]";
    reader = select.ExecuteReader();
    insert = target.CreateCommand();
    string[] names = new string[columns.Length];
    string[] marks = new string[columns.Length];
    for (int column = 0; column < columns.Length; column++) {
      names[column] = "[" + columns[column] + "]";
      marks[column] = "?";
      OleDbParameter parameter = insert.Parameters.Add("@p" + column, (OleDbType)types[column]);
      if (sizes[column] > 0) { parameter.Size = sizes[column]; }
      if (types[column] == 131) { parameter.Precision = precisions[column]; parameter.Scale = scales[column]; }
    }
    insert.CommandText = "INSERT INTO [" + table + "] (" + string.Join(", ", names) + ") VALUES (" + string.Join(", ", marks) + ")";
    values = new object[reader.FieldCount];
  }

  // Copies up to maxRows rows in one transaction (Jet limits locks per transaction) and returns how many.
  public int CopyBatch(int maxRows) {
    int copied = 0;
    using (OleDbTransaction transaction = target.BeginTransaction()) {
      insert.Transaction = transaction;
      while (copied < maxRows && reader.Read()) {
        reader.GetValues(values);
        for (int column = 0; column < values.Length; column++) { insert.Parameters[column].Value = values[column]; }
        insert.ExecuteNonQuery();
        copied++;
      }
      transaction.Commit();
    }
    return copied;
  }

  public void Dispose() {
    reader.Close();
    insert.Dispose();
  }

  // One SHA-256 per row over the given columns, sorted, so the comparison ignores row order.
  public static string RowHashes(OleDbConnection connection, string table, string[] columns, out int count) {
    OleDbCommand command = connection.CreateCommand();
    string[] names = new string[columns.Length];
    for (int column = 0; column < columns.Length; column++) { names[column] = "[" + columns[column] + "]"; }
    command.CommandText = "SELECT " + string.Join(", ", names) + " FROM [" + table + "]";
    List<string> hashes = new List<string>();
    using (OleDbDataReader rows = command.ExecuteReader())
    using (SHA256 sha = SHA256.Create()) {
      object[] rowValues = new object[rows.FieldCount];
      string[] parts = new string[rows.FieldCount];
      while (rows.Read()) {
        rows.GetValues(rowValues);
        for (int column = 0; column < rowValues.Length; column++) {
          object value = rowValues[column];
          if (value is DBNull) { parts[column] = "<NULL>"; }
          else if (value is byte[]) { parts[column] = "BIN:" + Convert.ToBase64String((byte[])value); }
          else if (value is DateTime) { parts[column] = ((DateTime)value).ToString("o", CultureInfo.InvariantCulture); }
          else { parts[column] = Convert.ToString(value, CultureInfo.InvariantCulture); }
        }
        hashes.Add(Convert.ToBase64String(sha.ComputeHash(Encoding.UTF8.GetBytes(string.Join("|", parts)))));
      }
    }
    hashes.Sort(StringComparer.Ordinal);
    count = hashes.Count;
    return string.Join(",", hashes);
  }

  // Reads rows until the first error and returns how many were readable; error is null when all were.
  public static int CountReadableRows(OleDbConnection connection, string table, out string error) {
    error = null;
    int count = 0;
    try {
      OleDbCommand command = connection.CreateCommand();
      command.CommandText = "SELECT * FROM [" + table + "]";
      using (OleDbDataReader rows = command.ExecuteReader()) {
        object[] rowValues = new object[rows.FieldCount];
        while (rows.Read()) {
          rows.GetValues(rowValues);
          count++;
        }
      }
    } catch (Exception exception) {
      error = exception.Message;
    }
    return count;
  }
}
'@
} catch {
  $compiledHelpers = $false
  $compileError = $_.Exception.Message
}

# PowerShell fallback with the same interface as MdbRowCopier (several times slower).
function New-PsRowCopier($SourceConnection, $TargetConnection, [string]$TableName, [string[]]$Columns, [int[]]$Types, [int[]]$Sizes, [byte[]]$Precisions, [byte[]]$Scales) {
  $select = $SourceConnection.CreateCommand()
  $select.CommandText = "SELECT * FROM [$TableName]"
  $insert = $TargetConnection.CreateCommand()
  $insert.CommandText = "INSERT INTO [$TableName] ($(($Columns | ForEach-Object { "[$_]" }) -join ', ')) VALUES ($((@('?') * $Columns.Count) -join ', '))"
  for ($column = 0; $column -lt $Columns.Count; $column++) {
    $parameter = $insert.Parameters.Add("@p$column", [Data.OleDb.OleDbType]$Types[$column])
    if ($Sizes[$column] -gt 0) { $parameter.Size = $Sizes[$column] }
    if ($Types[$column] -eq 131) { $parameter.Precision = $Precisions[$column]; $parameter.Scale = $Scales[$column] }
  }
  $copier = [pscustomobject]@{ Target = $TargetConnection; Reader = $select.ExecuteReader(); Insert = $insert; Values = (New-Object object[] $Columns.Count) }
  $copier | Add-Member ScriptMethod CopyBatch {
    param([int]$MaxRows)
    $copied = 0
    $transaction = $this.Target.BeginTransaction()
    $this.Insert.Transaction = $transaction
    try {
      while ($copied -lt $MaxRows -and $this.Reader.Read()) {
        $this.Reader.GetValues($this.Values) | Out-Null
        for ($column = 0; $column -lt $this.Values.Length; $column++) { $this.Insert.Parameters[$column].Value = $this.Values[$column] }
        $this.Insert.ExecuteNonQuery() | Out-Null
        $copied++
      }
      $transaction.Commit()
    } catch { $transaction.Rollback(); throw }
    return $copied
  }
  $copier | Add-Member ScriptMethod Dispose { $this.Reader.Close(); $this.Insert.Dispose() }
  return $copier
}

function Get-RowHashesPs($Connection, [string]$TableName, [string[]]$Columns) {
  $command = $Connection.CreateCommand()
  $command.CommandText = "SELECT $(($Columns | ForEach-Object { "[$_]" }) -join ', ') FROM [$TableName]"
  $reader = $command.ExecuteReader()
  $values = New-Object object[] $reader.FieldCount
  $sha = [Security.Cryptography.SHA256]::Create()
  $hashes = New-Object Collections.Generic.List[string]
  try {
    while ($reader.Read()) {
      $reader.GetValues($values) | Out-Null
      $parts = foreach ($value in $values) {
        if ($value -is [DBNull]) { '<NULL>' }
        elseif ($value -is [byte[]]) { 'BIN:' + [Convert]::ToBase64String($value) }
        elseif ($value -is [DateTime]) { $value.ToString('o', [Globalization.CultureInfo]::InvariantCulture) }
        else { [Convert]::ToString($value, [Globalization.CultureInfo]::InvariantCulture) }
      }
      $hashes.Add([Convert]::ToBase64String($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($parts -join '|'))))
    }
  } finally { $reader.Close() }
  $hashes.Sort([StringComparer]::Ordinal)
  return [pscustomobject]@{ Count = $hashes.Count; Rows = ($hashes -join ',') }
}

# How many rows can be read before the first error ($Error empty = all of them).
function Measure-ReadableRows($Connection, [string]$TableName) {
  if ($compiledHelpers) {
    $message = $null
    $count = [MdbRowCopier]::CountReadableRows($Connection, $TableName, [ref]$message)
    return [pscustomobject]@{ Count = $count; Error = [string]$message }
  }
  $count = 0
  try {
    $command = $Connection.CreateCommand()
    $command.CommandText = "SELECT * FROM [$TableName]"
    $reader = $command.ExecuteReader()
    $values = New-Object object[] $reader.FieldCount
    try { while ($reader.Read()) { $reader.GetValues($values) | Out-Null; $count++ } } finally { $reader.Close() }
    return [pscustomobject]@{ Count = $count; Error = '' }
  } catch {
    return [pscustomobject]@{ Count = $count; Error = $_.Exception.Message }
  }
}

# Column names and types plus one digest over all sorted row hashes. Only the digest is kept, so the
# fingerprints of every table fit in memory between reading and verifying. ExcludedColumns are left out
# on both sides when the rebuild path could not carry a column over.
function Get-TableFingerprint($Connection, [string]$TableName, [string[]]$ExcludedColumns = @()) {
  $command = $Connection.CreateCommand()
  $command.CommandText = "SELECT * FROM [$TableName] WHERE 1=0"
  $reader = $command.ExecuteReader()
  $names = @()
  $columns = @()
  for ($column = 0; $column -lt $reader.FieldCount; $column++) {
    $name = $reader.GetName($column)
    if ($name -in $ExcludedColumns) { continue }
    $names += $name
    $columns += "${name}:$($reader.GetFieldType($column).Name)"
  }
  $reader.Close()
  $names = [string[]]$names
  if ($compiledHelpers) {
    $count = 0
    $rows = [MdbRowCopier]::RowHashes($Connection, $TableName, $names, [ref]$count)
  } else {
    $hashes = Get-RowHashesPs $Connection $TableName $names
    $count = $hashes.Count
    $rows = $hashes.Rows
  }
  $sha = [Security.Cryptography.SHA256]::Create()
  $digest = [Convert]::ToBase64String($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes([string]$rows)))
  return [pscustomobject]@{ Columns = ($columns -join ','); Count = $count; Digest = $digest }
}

# Empty when both fingerprints match, otherwise the German reason. Pure, tested by scripts/test-script.ps1.
function Compare-TableFingerprint($Source, $Target, [string]$TableName) {
  if ($Source.Columns -cne $Target.Columns) { return "Spalten von $TableName weichen ab." }
  if ($Source.Count -ne $Target.Count) { return "Zeilenzahl von $TableName weicht ab ($($Source.Count) / $($Target.Count))." }
  if ($Source.Digest -cne $Target.Digest) { return "Inhalt von $TableName weicht ab." }
  return ''
}

# --- DAO (Access engine) ------------------------------------------------------------------------

# DAO is the Access engine itself: DBEngine.120 comes with Access/ACE, DBEngine.36 (Jet, 32-bit, .mdb only) with Windows.
function Get-DaoEngine {
  foreach ($name in 'DAO.DBEngine.120', 'DAO.DBEngine.36') {
    try { return New-Object -ComObject $name } catch { }
  }
  return $null
}

# Field and table properties worth keeping; the rest are structural or read-only and come with CREATE TABLE.
$daoPropertyNames = @(
  'DefaultValue', 'ValidationRule', 'ValidationText', 'Required', 'AllowZeroLength', 'Caption', 'Description', 'Format',
  'DecimalPlaces', 'InputMask', 'DisplayControl', 'RowSourceType', 'RowSource', 'BoundColumn', 'ColumnCount', 'ColumnHeads',
  'ColumnWidths', 'ListRows', 'ListWidth', 'LimitToList', 'ShowDatePicker', 'TextAlign', 'UnicodeCompression', 'IMEMode',
  'IMESentenceMode', 'OrderBy', 'Filter', 'SubdatasheetName', 'SubdatasheetHeight', 'SubdatasheetExpanded'
)
$daoBuiltInNames = @('DefaultValue', 'ValidationRule', 'ValidationText', 'Required', 'AllowZeroLength')

function Copy-DaoProperties($TargetDatabase, $SourceObject, $TargetObject, [string]$Label, $Counts) {
  foreach ($name in $daoPropertyNames) {
    try { $sourceProperty = $SourceObject.Properties.Item($name) } catch { continue }
    $value = $sourceProperty.Value
    if ($null -eq $value -or "$value" -eq '') { continue }
    try {
      if ($name -in $daoBuiltInNames) {
        # Built-in properties only accept the object member, not Properties.Item(...).Value
        $TargetObject.$name = $value
      } else {
        try { $TargetObject.Properties.Item($name).Value = $value }
        catch { $TargetObject.Properties.Append($TargetObject.CreateProperty($name, $sourceProperty.Type, $value)) }
      }
      $Counts.Properties++
    } catch {
      Write-Detail "Eigenschaft $Label.$name nicht übernommen: $($_.Exception.Message)" Yellow
      $Counts.Failed++
    }
  }
}

# Forms, reports, macros and modules live in Access's own storage, which only the compact path keeps.
function Get-LostObjects($Database) {
  $lost = foreach ($container in 'Forms', 'Reports', 'Scripts', 'Modules') {
    try { $count = $Database.Containers.Item($container).Documents.Count } catch { $count = 0 }
    if ($count -gt 0) { "$count $(@{ Forms = 'Formulare'; Reports = 'Berichte'; Scripts = 'Makros'; Modules = 'VBA-Module' }[$container])" }
  }
  return (@($lost) -join ', ')
}

# Rebuild path only: carries field properties, relationships, queries and table links over with DAO.
function Copy-DaoMetadata($Engine, [string]$SourcePath, [string]$TargetPath, [string]$SourcePassword) {
  $counts = [pscustomobject]@{ Properties = 0; Relations = 0; Queries = 0; Links = 0; Failed = 0; Lost = '' }
  $source = $Engine.OpenDatabase($SourcePath, $false, $true, (Get-DaoConnect $SourcePassword))
  $target = $Engine.OpenDatabase($TargetPath, $true, $false)
  try {
    foreach ($sourceTable in $source.TableDefs) {
      if ($sourceTable.Name -like 'MSys*' -or $sourceTable.Name -like '~*') { continue }
      if ($sourceTable.Connect) {
        # Linked table: only the link is recreated, the data stays where it is
        try {
          $link = $target.CreateTableDef($sourceTable.Name)
          $link.Connect = $sourceTable.Connect
          $link.SourceTableName = $sourceTable.SourceTableName
          $target.TableDefs.Append($link)
          Write-Detail "Verknüpfte Tabelle übernommen: $($sourceTable.Name) → $($sourceTable.SourceTableName)"
          $counts.Links++
        } catch {
          Write-Detail "Verknüpfte Tabelle $($sourceTable.Name) nicht übernommen: $($_.Exception.Message)" Yellow
          $counts.Failed++
        }
        continue
      }
      $targetTable = $target.TableDefs.Item($sourceTable.Name)
      Copy-DaoProperties $target $sourceTable $targetTable $sourceTable.Name $counts
      foreach ($sourceField in $sourceTable.Fields) {
        # Columns left out because of an unknown type do not exist in the new table
        try { $targetField = $targetTable.Fields.Item($sourceField.Name) } catch { continue }
        Copy-DaoProperties $target $sourceField $targetField "$($sourceTable.Name).$($sourceField.Name)" $counts
      }
    }
    foreach ($relation in $source.Relations) {
      if ($relation.Name -like 'MSys*') { continue }
      try {
        # The index step already copied the relationship's own index; the relationship recreates it
        try { $target.TableDefs.Item($relation.ForeignTable).Indexes.Delete($relation.Name) } catch { }
        $copy = $target.CreateRelation($relation.Name, $relation.Table, $relation.ForeignTable, $relation.Attributes)
        foreach ($field in $relation.Fields) {
          $newField = $copy.CreateField($field.Name)
          $newField.ForeignName = $field.ForeignName
          $copy.Fields.Append($newField)
        }
        $target.Relations.Append($copy)
        Write-Detail "Beziehung übernommen: $($relation.Name) ($($relation.Table) → $($relation.ForeignTable))"
        $counts.Relations++
      } catch {
        Write-Detail "Beziehung $($relation.Name) nicht übernommen: $($_.Exception.Message)" Yellow
        $counts.Failed++
      }
    }
    foreach ($query in $source.QueryDefs) {
      if ($query.Name -like '~*') { continue }
      try {
        $target.CreateQueryDef($query.Name, $query.SQL) | Out-Null
        Write-Detail "Abfrage übernommen: $($query.Name)"
        $counts.Queries++
      } catch {
        Write-Detail "Abfrage $($query.Name) nicht übernommen: $($_.Exception.Message)" Yellow
        $counts.Failed++
      }
    }
    $counts.Lost = Get-LostObjects $source
  } finally {
    $target.Close()
    $source.Close()
  }
  return $counts
}

# Compacts Source into Target with DAO; a password goes in the source locale argument as ";pwd=…".
function Invoke-DaoCompact($Engine, [string]$Source, [string]$Target, [string]$Password) {
  if ($Password) { $Engine.CompactDatabase($Source, $Target, [Type]::Missing, [Type]::Missing, (Get-DaoConnect $Password)) }
  else { $Engine.CompactDatabase($Source, $Target) }
}

# Rows Jet wrote into MSysCompactError because it dropped damaged records while compacting, counted per table and description.
function Get-CompactErrors($Engine, [string]$Path, [string]$Password) {
  $counts = @{}
  $database = $Engine.OpenDatabase($Path, $false, $true, (Get-DaoConnect $Password))
  try {
    try { $null = $database.TableDefs.Item('MSysCompactError') } catch { return $counts }
    $rows = $database.OpenRecordset('SELECT ErrorTable, ErrorDescription FROM MSysCompactError', 4)
    try {
      while (-not $rows.EOF) {
        $key = "$($rows.Fields.Item('ErrorTable').Value)`t$($rows.Fields.Item('ErrorDescription').Value)"
        $counts[$key] = 1 + [int]$counts[$key]
        $rows.MoveNext()
      }
    } finally { $rows.Close() }
  } finally { $database.Close() }
  return $counts
}

# --- repair steps -------------------------------------------------------------------------------

function Copy-ToWorkFolder($Run) {
  Invoke-Step 'Arbeitskopie anlegen (Original bleibt unverändert)' {
    Write-Detail "Arbeitsordner: $($Run.WorkFolder)"
    Copy-Item -LiteralPath $Run.SourcePath -Destination $Run.WorkSource
    # A read-only original passes its attribute on, which would block compacting and cleaning up
    [IO.File]::SetAttributes($Run.WorkSource, [IO.FileAttributes]::Normal)
    $originalHash = (Get-FileHash -LiteralPath $Run.SourcePath).Hash
    $copyHash = (Get-FileHash -LiteralPath $Run.WorkSource).Hash
    Write-Detail "SHA-256 Original: $originalHash"
    Write-Detail "SHA-256 Kopie:    $copyHash"
    if ($copyHash -ne $originalHash) { throw 'Kopie weicht vom Original ab (wird die Datei gerade beschrieben?).' }
    'Prüfsumme gleich'
  }
}

# Opens the work copy twice (ADO for schema, OLE DB .NET for rows). On a password error it asks for
# the password (interactive only, up to three tries), otherwise it explains the error.
function Open-SourceConnections($Run) {
  $attempts = 0
  while ($true) {
    try {
      $Run.SourceAdo = Open-Connection $Run.Provider $Run.WorkSource -ReadOnly -Password $Run.Password
      $Run.SourceNet = Open-NetConnection $Run.Provider $Run.WorkSource -ReadOnly -Password $Run.Password
      return
    } catch {
      $message = $_.Exception.Message
      Close-Quietly $Run.SourceAdo; $Run.SourceAdo = $null
      Close-Quietly $Run.SourceNet; $Run.SourceNet = $null
      if ((Test-PasswordError $message) -and $Run.Interactive -and $attempts -lt 3) {
        $attempts++
        if ($Run.Password) { Write-Detail 'Das Kennwort stimmt nicht.' Yellow } else { Write-Detail 'Die Datenbank hat ein Kennwort.' Yellow }
        $Run.Password = Read-Password
        if (-not $Run.Password) { throw 'Kein Kennwort eingegeben.' }
        Write-Detail 'Kennwort eingegeben (wird nicht protokolliert)'
        continue
      }
      $hint = Get-OpenErrorHint $message ([bool]$Run.Password)
      if ($hint) { throw "$message $hint" }
      throw
    }
  }
}

# Reads every table completely (row fingerprints are kept for the final comparison) and looks for
# the usual signs of damage: unreadable rows, row count vs. readable rows, duplicate AutoNumbers,
# missing STOERUNG index, MSysCompactError.
function Read-DatabaseContents($Run) {
  Invoke-Step 'Datei öffnen und Inhalt lesen' {
    Open-SourceConnections $Run
    Write-Detail 'Datei lässt sich mit dem Treiber öffnen'
    $Run.TableNames = @(Get-TableNames $Run.SourceAdo)
    if ($Run.TableNames.Count -eq 0) { throw 'Keine lesbaren Tabellen gefunden.' }
    foreach ($tableName in $Run.TableNames) { Read-Table $Run $tableName }
    try {
      $Run.LinkedTables = @(Get-LinkedTables $Run.SourceAdo)
      foreach ($link in $Run.LinkedTables) { Write-Detail "Verknüpfte Tabelle $($link.Name) ($($link.Type)): enthält keine eigenen Daten und wird nicht geprüft" Yellow }
    } catch { Write-Detail "Verknüpfte Tabellen nicht lesbar: $($_.Exception.Message)" Yellow }
    try {
      $Run.Indexes = @(Get-Indexes $Run.SourceAdo)
      foreach ($group in ($Run.Indexes | Group-Object Table, Name)) {
        $first = $group.Group[0]
        $kind = if ($first.Primary) { 'Primärschlüssel' } elseif ($first.Unique) { 'eindeutig' } else { 'mit Duplikaten' }
        Write-Detail ("Index {0}.{1} [{2}] ({3})" -f $first.Table, $first.Name, (($group.Group | Sort-Object Position | ForEach-Object Column) -join ', '), $kind)
      }
      if ($Run.Indexes.Count -eq 0) { Write-Detail 'Keine Indizes gefunden' }
    } catch { Add-Finding Warning "Indizes nicht lesbar: $($_.Exception.Message)" }
    try {
      $queryCount = Get-QueryCount $Run.SourceAdo
      Write-Detail "$queryCount Abfragen gefunden"
    } catch { Add-Finding Warning "Abfragen nicht lesbar: $($_.Exception.Message)" }
    try {
      if (Test-TableExists $Run.SourceAdo 'MSysCompactError') {
        $Run.SourceHadCompactErrors = $true
        Add-Finding Warning 'Tabelle MSysCompactError vorhanden: Ein früheres Komprimieren hat beschädigte Datensätze verworfen und dort vermerkt.'
      }
    } catch { }
    Test-StoerungIndex $Run
    $linkedNote = if ($Run.LinkedTables.Count -gt 0) { ", $($Run.LinkedTables.Count) verknüpft" } else { '' }
    "$($Run.TableNames.Count) Tabellen$linkedNote`: $($Run.TableNames -join ', ')"
  }
}

function Read-Table($Run, [string]$TableName) {
  try {
    $rowCount = [long](Invoke-NetScalar $Run.SourceNet "SELECT COUNT(*) FROM [$TableName]")
  } catch {
    Add-Finding Error "Tabelle $TableName`: Zeilenzahl nicht ermittelbar: $($_.Exception.Message)"
    $rowCount = -1
  }
  try {
    $print = Get-TableFingerprint $Run.SourceNet $TableName
    $Run.SourcePrints[$TableName] = $print
    if ($rowCount -ge 0 -and $print.Count -ne $rowCount) {
      Add-Finding Warning "Tabelle $TableName`: Zeilenzahl laut Tabelle $rowCount, tatsächlich lesbar $($print.Count). Ein Index oder die Zählung ist beschädigt."
    } else {
      Write-Detail "Tabelle $TableName`: $($print.Count) Zeilen, alle lesbar"
    }
  } catch {
    $readable = Measure-ReadableRows $Run.SourceNet $TableName
    $reason = if ($readable.Error) { $readable.Error } else { $_.Exception.Message }
    $of = if ($rowCount -ge 0) { " von $rowCount" } else { '' }
    Add-Finding Error "Tabelle $TableName`: nur $($readable.Count)$of Zeilen lesbar, dann: $reason"
  }
  try {
    foreach ($column in @(Get-AutoNumberColumns $Run.SourceAdo $TableName)) {
      $duplicates = @(Get-DuplicateValues $Run.SourceNet $TableName $column 5)
      if ($duplicates.Count -eq 0) { continue }
      $more = if ($duplicates.Count -gt 5) { ' und weitere' } else { '' }
      Add-Finding Warning ("Tabelle {0}: AutoWert-Spalte {1} hat doppelte Werte: {2}{3}. Das zerstört typischerweise den Primärschlüssel." -f $TableName, $column, (($duplicates | Select-Object -First 5) -join ', '), $more)
    }
  } catch { Write-Detail "Tabelle $TableName`: AutoWert-Duplikate nicht prüfbar: $($_.Exception.Message)" Yellow }
}

# Known case STOER2000.mdb: the incident program expects index "Id" on STOERUNG.ID.
function Test-StoerungIndex($Run) {
  if ($Run.TableNames -notcontains 'STOERUNG') { return }
  try { $columns = @(Get-ColumnNames $Run.SourceNet 'STOERUNG') } catch { return }
  if ($columns -notcontains 'ID') {
    Add-Finding Warning 'STOERUNG hat keine Spalte ID, der Index Id lässt sich nicht anlegen.'
    return
  }
  if (@($Run.Indexes | Where-Object { $_.Table -eq 'STOERUNG' -and $_.Name -eq 'Id' }).Count -gt 0) {
    Write-Detail 'STOERUNG: Index Id vorhanden'
    return
  }
  $action = if ($Run.Options.SkipIndexFix) { 'wird wegen /ohneindex nicht angelegt' } elseif ($Run.Options.CheckOnly) { 'die Reparatur legt ihn an' } else { 'wird angelegt' }
  Add-Finding Warning "STOERUNG: Index Id fehlt, Access meldet dann „Id ist in dieser Tabelle kein Index“ ($action)."
}

# Main path: the Access engine's own compact keeps everything (forms, reports, VBA, queries, relationships,
# field properties). Returns $true on success; on failure the reason is logged and the target removed.
function Invoke-CompactRepair($Run, [string]$Label = 'Mit der Access-Engine reparieren (wie „Komprimieren und reparieren“)') {
  try {
    Invoke-Step $Label {
      # Compact a second copy, so the read connections on the first one cannot block it
      $compactSource = Join-Path $Run.WorkFolder ('kompakt_quelle' + $Run.Extension)
      Copy-Item -LiteralPath $Run.WorkSource -Destination $compactSource
      $errorsBefore = Get-CompactErrors $Run.Dao $compactSource $Run.Password
      Invoke-DaoCompact $Run.Dao $compactSource $Run.WorkTarget $Run.Password
      [IO.File]::Delete($compactSource)
      Assert-NoDroppedRecords $Run $errorsBefore
      Write-Detail 'Alles bleibt erhalten: Tabellen, Indizes, Feldeigenschaften, Abfragen, Beziehungen, Formulare, Berichte, Makros, VBA'
      Format-Size (Get-Item -LiteralPath $Run.WorkTarget).Length
    }
    return $true
  } catch {
    Add-Finding Warning "Die Access-Engine kann die Datei nicht komprimieren: $($_.Exception.Message)"
    if (Test-Path -LiteralPath $Run.WorkTarget) { [IO.File]::Delete($Run.WorkTarget) }
    return $false
  }
}

# Entries in MSysCompactError that the source did not have mean Jet dropped damaged records while
# compacting. That counts as failure (the caller falls back to the rebuild), so nothing is lost silently.
function Assert-NoDroppedRecords($Run, $ErrorsBefore) {
  $errorsAfter = Get-CompactErrors $Run.Dao $Run.WorkTarget (Get-TargetPassword $Run)
  $dropped = 0
  foreach ($key in $errorsAfter.Keys) {
    $new = $errorsAfter[$key] - [int]$ErrorsBefore[$key]
    if ($new -le 0) { continue }
    $table, $description = $key -split "`t", 2
    Write-Detail "Tabelle ${table}: $new Datensätze verworfen ($description)" Yellow
    $dropped += $new
  }
  if ($dropped -gt 0) { throw "Beim Komprimieren hat die Access-Engine $dropped beschädigte Datensätze verworfen (MSysCompactError)." }
}

# After compacting, the result may or may not carry the source password; find out which one opens it.
function Get-TargetPassword($Run) {
  if (-not $Run.Password) { return '' }
  try {
    Close-Quietly (Open-NetConnection $Run.Provider $Run.WorkTarget -ReadOnly)
    return ''
  } catch {
    if (Test-PasswordError $_.Exception.Message) { return $Run.Password }
    throw
  }
}

# What the rebuild path cannot carry over. Also fills SkippedColumns (columns without a Jet type).
function Get-RebuildLosses($Run) {
  $losses = @()
  if ($Run.Dao) {
    try {
      $database = $Run.Dao.OpenDatabase($Run.WorkSource, $false, $true, (Get-DaoConnect $Run.Password))
      try { $lost = Get-LostObjects $database } finally { $database.Close() }
      if ($lost) { $losses += $lost }
    } catch { $losses += 'Formulare, Berichte, Makros, VBA (nicht prüfbar)' }
  } elseif ($Run.LinkedTables.Count -gt 0) { $losses += "$($Run.LinkedTables.Count) verknüpfte Tabellen" }
  $Run.SkippedColumns = @()
  foreach ($tableName in $Run.TableNames) {
    try { $Run.SkippedColumns += (Get-ColumnPlan $Run.SourceAdo $tableName).Skipped } catch { }
  }
  if ($Run.SkippedColumns.Count -gt 0) { $losses += 'Spalten ohne passenden Typ: ' + (($Run.SkippedColumns | ForEach-Object { "$($_.Table).$($_.Column)" }) -join ', ') }
  return $losses
}

# Names what the rebuild would lose and asks before going on. /notfall is the explicit consent; without
# a terminal (/ohnepause) the answer is no, so nothing is lost unnoticed.
function Confirm-RebuildLosses($Run) {
  $losses = @(Get-RebuildLosses $Run)
  if ($losses.Count -eq 0) { return }
  Write-Step '!' 'Auf dem Notfallweg gehen verloren:' Yellow
  foreach ($loss in $losses) { Write-Detail $loss Yellow }
  if ($Run.Options.ForceRebuild) { Write-Detail 'Mit /notfall ausdrücklich gewünscht, es geht weiter.'; return }
  $accepted = $false
  if ($Run.Interactive) {
    $answer = ([string](Read-Host '  Trotzdem mit Verlust reparieren? (J = ja, Enter = nein)')).Trim().ToUpperInvariant()
    $accepted = ($answer -in 'J', 'JA')
  } else { Write-Detail 'Ohne Rückfrage (/ohnepause) wird nicht mit Verlust repariert. /notfall erlaubt es ausdrücklich.' Yellow }
  if ($accepted) { return }
  $Run.Cancelled = $true
  Add-Finding Warning 'Der Notfallweg wurde abgelehnt, es wurde keine _repariert-Datei angelegt.'
  Stop-Run 'Abgebrochen: Der Notfallweg wurde abgelehnt.'
}

# Fallback: new file, same tables and columns, all rows, indexes, then DAO metadata.
function Invoke-RebuildRepair($Run) {
  $targetNet = $null
  try {
    Invoke-Step 'Neue leere Datenbank anlegen' {
      $engineType = if ($Run.Header.IsAce -or $Run.Extension -eq '.accdb') { 6 } else { 5 }
      $catalog = New-Object -ComObject ADOX.Catalog
      $catalog.Create("Provider=$($Run.Provider);Data Source=$($Run.WorkTarget);Jet OLEDB:Engine Type=$engineType") | Out-Null
      $catalog.ActiveConnection.Close()
      if ($engineType -eq 6) { 'Format .accdb' } elseif ($Run.Header.Version -eq 0) { 'Format .mdb (Jet 4, das Original ist Jet 3)' } else { 'Format .mdb (Jet 4)' }
    }
    $targetNet = Open-NetConnection $Run.Provider $Run.WorkTarget
    foreach ($tableName in $Run.TableNames) {
      Invoke-Step "Tabelle $tableName kopieren" { "$(Copy-Table $Run.SourceAdo $Run.SourceNet $targetNet $tableName) Zeilen" }
    }
  } finally { Close-Quietly $targetNet }

  Invoke-Step 'Indizes übernehmen' {
    $connection = Open-Connection $Run.Provider $Run.WorkTarget
    try {
      $created = 0
      foreach ($group in ($Run.Indexes | Group-Object Table, Name)) {
        $first = $group.Group[0]
        $skippedIndexColumns = @($group.Group | Where-Object { $column = $_.Column; $Run.SkippedColumns | Where-Object { $_.Table -eq $first.Table -and $_.Column -eq $column } })
        if ($skippedIndexColumns.Count -gt 0) {
          Write-Detail "Index $($first.Table).$($first.Name) nicht übernommen: enthält eine ausgelassene Spalte" Yellow
          continue
        }
        $columnList = ($group.Group | Sort-Object Position | ForEach-Object { "[$($_.Column)]" }) -join ', '
        $unique = if ($first.Unique -and -not $first.Primary) { 'UNIQUE ' } else { '' }
        $primary = if ($first.Primary) { ' WITH PRIMARY' } else { '' }
        $connection.Execute("CREATE ${unique}INDEX [$($first.Name)] ON [$($first.Table)] ($columnList)$primary") | Out-Null
        Write-Detail "übernommen: $($first.Table).$($first.Name) $columnList"
        $created++
      }
    } finally { Close-Quietly $connection }
    "$created übernommen"
  }

  if ($Run.Dao) {
    Invoke-Step 'Feldeigenschaften, Beziehungen und Abfragen übernehmen' {
      $counts = Copy-DaoMetadata $Run.Dao $Run.WorkSource $Run.WorkTarget $Run.Password
      Write-Detail "$($counts.Properties) Eigenschaften, $($counts.Relations) Beziehungen, $($counts.Queries) Abfragen, $($counts.Links) verknüpfte Tabellen übernommen"
      if ($counts.Failed -gt 0) { Add-Finding Warning "$($counts.Failed) Eigenschaften, Beziehungen oder Abfragen nicht übernommen (Einzelheiten im Protokoll)" }
      if ($counts.Lost) { Add-Finding Warning "Nicht übertragbar, fehlen in der reparierten Datei: $($counts.Lost)" }
      else { Write-Detail 'Keine Formulare, Berichte, Makros oder VBA-Module, es fehlt nichts.' }
      'fertig'
    }
  } else {
    $missing = 'Feldeigenschaften, Beziehungen, Abfragen, Formulare, Berichte, Makros und VBA'
    if ($Run.LinkedTables.Count -gt 0) { $missing += " sowie $($Run.LinkedTables.Count) verknüpfte Tabellen" }
    Add-Finding Warning "Ohne Access-Engine fehlen $missing."
  }
}

# Schema comes from ADO (proven type mapping), rows go through the compiled copier.
function Copy-Table($SourceSchemaConnection, $SourceConnection, $TargetConnection, [string]$TableName) {
  $plan = Get-ColumnPlan $SourceSchemaConnection $TableName
  foreach ($skipped in $plan.Skipped) {
    Write-Detail "Spalte $TableName.$($skipped.Column) (ADO-Typ $($skipped.Type)) hat keinen passenden Typ und wird ausgelassen" Yellow
  }
  if ($plan.Names.Count -eq 0) { throw "Tabelle $TableName hat keine übertragbare Spalte." }
  $definitions = @($plan.Definitions)
  $create = $TargetConnection.CreateCommand()
  $create.CommandText = "CREATE TABLE [$TableName] ($($definitions -join ', '))"
  $create.ExecuteNonQuery() | Out-Null
  $typeSummary = ($definitions | ForEach-Object { ($_ -replace '^\[[^\]]*\] ', '') -replace '\(.*$', '' } | Group-Object | Sort-Object Count -Descending | ForEach-Object { "$($_.Count)× $($_.Name)" }) -join ', '
  Write-Detail "Tabelle angelegt: $($plan.Names.Count) Spalten ($typeSummary)"
  $counterColumns = @($definitions | Where-Object { $_ -like '* COUNTER' })
  if ($counterColumns.Count -gt 0) { Write-Detail "AutoWert-Spalten (Werte werden 1:1 übernommen): $($counterColumns -replace ' COUNTER', '' -join ', ')" }

  $columnNames = [string[]]@($plan.Names)
  $types = [int[]]@($plan.Types)
  $sizes = [int[]]@($plan.Sizes)
  $precisions = [byte[]]@($plan.Precisions)
  $scales = [byte[]]@($plan.Scales)

  $total = [int](Invoke-NetScalar $SourceConnection "SELECT COUNT(*) FROM [$TableName]")
  $copier = if ($compiledHelpers) { New-Object MdbRowCopier $SourceConnection, $TargetConnection, $TableName, $columnNames, $types, $sizes, $precisions, $scales }
            else { New-PsRowCopier $SourceConnection $TargetConnection $TableName $columnNames $types $sizes $precisions $scales }
  $copied = 0
  $nextReport = 5000
  $watch = [Diagnostics.Stopwatch]::StartNew()
  Write-Detail "Kopiere $total Zeilen, Zwischenspeichern alle 1000 Zeilen"
  try {
    while ($true) {
      $batch = $copier.CopyBatch(1000)
      $copied += $batch
      if ($batch -lt 1000) { break }
      $rate = $copied / [Math]::Max(0.001, $watch.Elapsed.TotalSeconds)
      $remaining = [TimeSpan]::FromSeconds([Math]::Max(0, $total - $copied) / [Math]::Max(1, $rate))
      $status = '{0} von {1} Zeilen · {2:N0} Zeilen/s · noch ca. {3}' -f $copied, $total, $rate, (Format-Duration $remaining)
      Write-Progress -Activity "Tabelle $TableName kopieren" -Status $status -PercentComplete ([Math]::Min(100, 100 * $copied / [Math]::Max(1, $total)))
      if ($copied -ge $nextReport) { Write-Detail $status; $nextReport += 5000 }
    }
    Write-Detail ('{0} Zeilen geschrieben · {1:N0} Zeilen/s' -f $copied, ($copied / [Math]::Max(0.001, $watch.Elapsed.TotalSeconds)))
  } finally {
    $copier.Dispose()
    Write-Progress -Activity "Tabelle $TableName kopieren" -Completed
  }
  return $copied
}

# Known case STOER2000.mdb: the incident program expects index "Id" on STOERUNG.ID; Access then reports "Id ist kein Index".
function Repair-StoerungIndex($Run) {
  if ($Run.TableNames -notcontains 'STOERUNG') { return }
  if ($Run.Options.SkipIndexFix) { Write-Detail 'Index Id für STOERUNG: übersprungen (/ohneindex)'; return }
  Invoke-Step 'Index Id für STOERUNG prüfen' {
    $connection = Open-Connection $Run.Provider $Run.WorkTarget -Password $Run.TargetPassword
    try {
      $hasIdIndex = @(Get-Indexes $connection) | Where-Object { $_.Table -eq 'STOERUNG' -and $_.Name -eq 'Id' }
      if ($hasIdIndex) { 'vorhanden' } else {
        try {
          $connection.Execute('CREATE INDEX [Id] ON STOERUNG ([ID])') | Out-Null
          Write-Detail 'Der Index Id auf STOERUNG.ID fehlte, das Störungsprogramm erwartet ihn.'
          'neu angelegt'
        } catch {
          Add-Finding Warning "Index Id nicht anlegbar (keine Spalte ID?): $($_.Exception.Message)"
          'nicht möglich'
        }
      }
    } finally { Close-Quietly $connection }
  }
}

# The result keeps the original's password: the rebuild creates a file without one, and compacting
# may drop it, so set it with DAO when needed.
function Set-TargetPassword($Run) {
  if (-not $Run.Password -or $Run.TargetPassword) { return }
  if (-not $Run.Dao) {
    Add-Finding Warning 'Die reparierte Datei hat kein Kennwort mehr (ohne Access-Engine nicht setzbar). In Access neu vergeben.'
    return
  }
  Invoke-Step 'Kennwort der reparierten Datei setzen' {
    try {
      $database = $Run.Dao.OpenDatabase($Run.WorkTarget, $true, $false, '')
      try { $database.NewPassword('', $Run.Password) } finally { $database.Close() }
      $Run.TargetPassword = $Run.Password
      'wie im Original'
    } catch {
      Add-Finding Warning "Die reparierte Datei hat kein Kennwort mehr, Setzen scheiterte: $($_.Exception.Message). In Access neu vergeben."
      'nicht möglich'
    }
  }
}

# Compares every table of the result with the fingerprints taken from the work copy.
# Repair mode: one step per table, a difference stops the run. Check mode: differences become findings.
function Test-RepairResult($Run, [switch]$AsFindings) {
  $targetNet = Open-NetConnection $Run.Provider $Run.WorkTarget -ReadOnly -Password $Run.TargetPassword
  try {
    foreach ($tableName in $Run.TableNames) {
      $sourcePrint = $Run.SourcePrints[$tableName]
      if ($AsFindings) {
        if (-not $sourcePrint) { continue }
        try {
          $difference = Compare-TableFingerprint $sourcePrint (Get-TableFingerprint $targetNet $tableName) $tableName
        } catch { $difference = "$tableName nach dem Komprimieren nicht lesbar: $($_.Exception.Message)" }
        if ($difference) { Add-Finding Error "Probekomprimierung: $difference Der Hauptweg würde scheitern." }
        else { Write-Detail "Probekomprimierung: $tableName unverändert ($($sourcePrint.Count) Zeilen)" }
        continue
      }
      Invoke-Step "Prüfen: $tableName" {
        # Without a fingerprint the table was unreadable; reading it again shows the real error
        # Columns the rebuild had to leave out are compared on neither side
        $excluded = @($Run.SkippedColumns | Where-Object { $_.Table -eq $tableName } | ForEach-Object { $_.Column })
        if (-not $sourcePrint -or $excluded.Count -gt 0) { $sourcePrint = Get-TableFingerprint $Run.SourceNet $tableName $excluded }
        $difference = Compare-TableFingerprint $sourcePrint (Get-TableFingerprint $targetNet $tableName $excluded) $tableName
        if ($difference) { throw $difference }
        Write-Detail 'Spaltennamen und -typen gleich'
        Write-Detail "Zeilenzahl gleich ($($sourcePrint.Count))"
        Write-Detail 'Prüfsumme jeder Zeile über alle Spalten gleich (Reihenfolge egal)'
        "alle $($sourcePrint.Count) Zeilen identisch"
      }
    }
    # Access creates MSysCompactError when compacting had to drop damaged records
    if ($Run.RepairMode -ne 'rebuild' -and -not $Run.SourceHadCompactErrors) {
      try {
        $ado = Open-Connection $Run.Provider $Run.WorkTarget -ReadOnly -Password $Run.TargetPassword
        try {
          if (Test-TableExists $ado 'MSysCompactError') { Add-Finding Warning 'Das Komprimieren hat MSysCompactError angelegt: Access hat beschädigte Datensätze gefunden und vermerkt.' }
        } finally { Close-Quietly $ado }
      } catch { }
    }
  } finally { Close-Quietly $targetNet }
}

# Check mode: compact a throwaway copy in %TEMP% and compare it, i.e. a dry run of the main path.
function Test-CompactDryRun($Run) {
  if (-not $Run.Dao) {
    Add-Finding Warning 'Access-Engine (DAO) nicht gefunden: Eine Reparatur ginge nur über den Notfallweg.'
    return
  }
  if (-not (Invoke-CompactRepair $Run 'Probekomprimierung im Temp-Ordner (wie „Komprimieren und reparieren“)')) {
    Write-Detail 'Eine Reparatur nähme den Notfallweg (Neuaufbau der Tabellen).' Yellow
    $losses = @(Get-RebuildLosses $Run)
    if ($losses.Count -gt 0) { Add-Finding Warning ('Auf dem Notfallweg gehen verloren: {0}' -f ($losses -join '; ')) }
    return
  }
  Invoke-Step 'Probekomprimierung mit dem Original vergleichen' {
    $Run.TargetPassword = Get-TargetPassword $Run
    $before = @($script:findings | Where-Object { $_.Level -eq 'Error' }).Count
    Test-RepairResult $Run -AsFindings
    if (@($script:findings | Where-Object { $_.Level -eq 'Error' }).Count -gt $before) { 'Abweichungen, siehe oben' } else { 'Hauptweg würde funktionieren' }
  }
}

function Publish-Result($Run) {
  Invoke-Step 'Reparierte Datei ablegen' {
    Copy-Item -LiteralPath $Run.WorkTarget -Destination $Run.TargetPath
    Write-Detail ('Original {0} → neu {1} (wird nach "Komprimieren und reparieren" in Access kleiner)' -f (Format-Size $Run.Header.Length), (Format-Size (Get-Item -LiteralPath $Run.TargetPath).Length))
    $Run.TargetPath
  }
}

function Write-Summary($Run, [bool]$Succeeded) {
  Write-Host ''
  Write-Step '•' '──── Zusammenfassung ────' Cyan
  Write-Detail "Modus:    $(Get-ModeName $Run.Options)" Gray
  if ($Run.Options.CheckOnly) { Write-Detail "Ergebnis: Prüfprotokoll $($Run.LogPath)" Gray }
  elseif ($Succeeded) {
    $way = if ($Run.RepairMode -eq 'compact') { 'Access-Engine (Hauptweg)' } else { 'Neuaufbau (Notfallweg)' }
    Write-Detail "Ergebnis: $($Run.TargetPath), repariert per $way" Gray
  } else { Write-Detail 'Ergebnis: keine _repariert-Datei, das Original ist unverändert' Gray }
  Write-Detail "Dauer:    $(Format-Duration $Run.Watch.Elapsed)" Gray
  $errors = @($script:findings | Where-Object { $_.Level -eq 'Error' })
  $warnings = @($script:findings | Where-Object { $_.Level -eq 'Warning' })
  if ($script:findings.Count -eq 0) { Write-Detail '✓ Keine Auffälligkeiten' Green; return }
  Write-Detail ("Auffälligkeiten: {0} Fehler, {1} Warnungen" -f $errors.Count, $warnings.Count) Gray
  foreach ($finding in $script:findings) {
    if ($finding.Level -eq 'Error') { Write-Detail "✕ $($finding.Text)" Red } else { Write-Detail "⚠ $($finding.Text)" Yellow }
  }
}

# --- main ---------------------------------------------------------------------------------------

# Outcome text for the overview. Pure, tested by scripts/test-script.ps1.
function Get-RunOutcome($Result) {
  if ($Result.Cancelled) { return 'abgebrochen' }
  if (-not $Result.Succeeded) { return 'fehlgeschlagen' }
  if ($Result.CheckOnly) {
    if ($Result.Errors -gt 0) { return 'Prüfung: Fehler gefunden' }
    if ($Result.Warnings -gt 0) { return 'Prüfung: Warnungen' }
    return 'Prüfung: in Ordnung'
  }
  if ($Result.RepairMode -eq 'compact') { return 'repariert' }
  return 'repariert (Notfallweg)'
}

# 1 = something failed or was cancelled (also a file that was not found), 2 = a check found errors, else 0.
# Pure, tested by scripts/test-script.ps1.
function Get-ExitCode($Results, [int]$MissingCount) {
  if ($MissingCount -gt 0) { return 1 }
  if (@($Results | Where-Object { -not $_.Succeeded }).Count -gt 0) { return 1 }
  if (@($Results | Where-Object { $_.CheckOnly -and $_.Errors -gt 0 }).Count -gt 0) { return 2 }
  return 0
}

# One line per file at the end of a run with several databases.
function Write-Overview($Results, [string[]]$Missing) {
  Write-Host ''
  Write-Host '  ──── Übersicht ────' -ForegroundColor Cyan
  foreach ($result in $Results) {
    $color = if (-not $result.Succeeded -or $result.Errors -gt 0) { 'Red' } elseif ($result.Warnings -gt 0 -or $result.RepairMode -eq 'rebuild') { 'Yellow' } else { 'Green' }
    Write-Host ('  {0,-32} {1}  ({2})' -f $result.File, (Get-RunOutcome $result), (Format-Duration $result.Duration)) -ForegroundColor $color
    Write-Host "      Protokoll: $($result.LogPath)" -ForegroundColor DarkGray
  }
  foreach ($name in $Missing) { Write-Host ('  {0,-32} nicht gefunden' -f $name) -ForegroundColor Red }
}

# Repairs or checks one database from start to log file. Every file starts with an empty log and no findings.
function Invoke-DatabaseRun($Options, [string]$SourcePath, [string]$Provider, $Dao, [bool]$Interactive) {
  $script:logLines.Clear()
  $script:findings.Clear()
  $script:stopReported = $false
  $setupError = ''

  # Everything the steps share lives in one hashtable, so functions can update it without $script: scope tricks.
  $extension = [IO.Path]::GetExtension($SourcePath).ToLowerInvariant()
  $baseName = [IO.Path]::GetFileNameWithoutExtension($SourcePath)
  $workFolder = Join-Path $env:TEMP ('mdb_reparatur_' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
  $run = @{
    Options = $Options; Interactive = $Interactive; Provider = $Provider; Password = $Options.Password; TargetPassword = ''
    SourcePath = $SourcePath; Extension = $extension; OutputFolder = ''; TargetPath = ''; LogPath = ''
    WorkFolder = $workFolder; WorkSource = (Join-Path $workFolder "quelle$extension"); WorkTarget = (Join-Path $workFolder "ziel$extension")
    Header = $null; Dao = $Dao; SourceAdo = $null; SourceNet = $null; TableNames = @(); Indexes = @(); SourcePrints = @{}
    LinkedTables = @(); SkippedColumns = @(); Cancelled = $false
    SourceHadCompactErrors = $false; RepairMode = ''; Watch = [Diagnostics.Stopwatch]::StartNew()
  }

  $succeeded = $false
  try {
    $run.OutputFolder = Resolve-OutputFolder $SourcePath $Options.TargetFolder
    if (-not [IO.Directory]::Exists($run.OutputFolder)) { [void][IO.Directory]::CreateDirectory($run.OutputFolder) }
    if ($Options.CheckOnly) {
      $run.LogPath = Get-FreeTargetPath $run.OutputFolder $baseName '_pruefung' '.log'
    } else {
      $run.TargetPath = Get-FreeTargetPath $run.OutputFolder $baseName '_repariert' $extension
      $run.LogPath = [IO.Path]::ChangeExtension($run.TargetPath, '.log')
    }
  } catch {
    $run.OutputFolder = Split-Path -Parent $SourcePath
    $run.LogPath = Join-Path $run.OutputFolder "${baseName}_reparatur_fehler.log"
    $setupError = "Zielordner nicht verwendbar: $($_.Exception.Message)"
  }

  Write-Host ''
  Write-Step '•' "Quelle:  $SourcePath"
  $sourceInfo = Get-Item -LiteralPath $SourcePath
  Write-Detail ('{0}, zuletzt geändert {1:dd.MM.yyyy HH:mm:ss}' -f (Format-Size $sourceInfo.Length), $sourceInfo.LastWriteTime)
  if ($Options.CheckOnly) { Write-Step '•' "Prüfprotokoll: $($run.LogPath)" } else { Write-Step '•' "Ziel:    $($run.TargetPath)" }
  foreach ($line in (Get-OptionsSummary $Options ([bool]$run.Password))) { Write-Step '•' $line }
  Write-Step '•' ('Treiber: {0}, PowerShell {1} ({2}), Windows {3}' -f $Provider, $PSVersionTable.PSVersion, $(if ([Environment]::Is64BitProcess) { '64 Bit' } else { '32 Bit' }), [Environment]::OSVersion.Version)
  if ($Dao) { Write-Step '•' "Access-Engine: DAO $($Dao.Version)" }
  else { Write-Step '•' 'Access-Engine (DAO) nicht gefunden: nur Neuaufbau der Tabellen möglich' Yellow }
  if ($compiledHelpers) { Write-Step '•' 'Kopiermodus: schnell (kompiliert)' }
  else { Write-Step '•' "Kopiermodus: langsam (PowerShell), Kompilieren nicht möglich: $compileError" Yellow }
  Write-Host ''

  try {
    if ($setupError) { throw $setupError }
    Invoke-Step 'Vorprüfung (Sperre, Dateikopf, Größe, Speicherplatz)' {
      Invoke-PreChecks $run
      $run.Header.Format
    }

    New-Item -ItemType Directory -Path $run.WorkFolder | Out-Null
    Copy-ToWorkFolder $run
    Read-DatabaseContents $run

    if ($Options.CheckOnly) {
      Test-CompactDryRun $run
    } else {
      $run.RepairMode = 'rebuild'
      if ($Options.ForceRebuild) { Write-Detail 'Notfallweg erzwungen (/notfall): Komprimieren wird übersprungen.' Yellow }
      elseif (-not $run.Dao) { Write-Detail 'Die Access-Engine (DAO) ist nicht verfügbar, nur der Neuaufbau der Tabellen ist möglich.' Yellow }
      elseif (Invoke-CompactRepair $run) { $run.RepairMode = 'compact'; $run.TargetPassword = Get-TargetPassword $run }
      if ($run.RepairMode -eq 'rebuild') {
        if (-not $Options.ForceRebuild) { Write-Detail 'Weiter mit dem Neuaufbau der Tabellen (Notfallweg).' Yellow }
        Confirm-RebuildLosses $run
        Invoke-RebuildRepair $run
      }
      Repair-StoerungIndex $run
      Set-TargetPassword $run
      Test-RepairResult $run
      Publish-Result $run
    }
    $succeeded = $true
  } catch {
    Write-Host ''
    Write-Step '✕' "Fehler: $($_.Exception.Message)" Red
    Write-Detail "Stelle: $($_.InvocationInfo.PositionMessage -replace '\s+', ' ')" Red
    if (-not $script:stopReported) { Add-Finding Error $_.Exception.Message -Silent }
    if ($Options.CheckOnly) { Write-Detail 'Prüfung abgebrochen. Das Original ist unverändert.' Red }
    else { Write-Detail 'Es wurde keine _repariert-Datei angelegt. Das Original ist unverändert.' Red }
  } finally {
    Close-Quietly $run.SourceNet
    Close-Quietly $run.SourceAdo
    if (-not $succeeded -and -not $Options.CheckOnly) { $run.LogPath = Join-Path $run.OutputFolder "${baseName}_reparatur_fehler.log" }
    if ($succeeded -and -not $Options.CheckOnly) {
      if ($run.RepairMode -eq 'compact') { Write-Detail 'Repariert mit der Access-Engine: Es ist alles erhalten geblieben.' Green }
      else { Write-Detail 'Repariert per Neuaufbau (Notfallweg): Was nicht übertragbar war, steht oben gelb.' Yellow }
      Write-Detail 'Tipp: in Access einmal "Datenbanktools > Datenbank komprimieren und reparieren" ausführen.'
      Write-Detail 'Schreibt ein Programm weiter ins Original, fehlen in der Kopie alle späteren Einträge.'
    }
    Write-Summary $run $succeeded
    if (Save-Log $run.LogPath) { Write-Host "`n  Protokoll gespeichert: $($run.LogPath)" -ForegroundColor DarkGray }
    else {
      $fallbackLog = Join-Path $env:TEMP ([IO.Path]::GetFileName($run.LogPath))
      if (Save-Log $fallbackLog) { $run.LogPath = $fallbackLog; Write-Host "`n  Zielordner nicht beschreibbar, Protokoll gespeichert: $fallbackLog" -ForegroundColor Yellow }
    }
    # Remove-Item fails on 8.3 short TEMP paths (e.g. HE57C~1.NGU); the .NET call does not.
    try { if ([IO.Directory]::Exists($run.WorkFolder)) { [IO.Directory]::Delete($run.WorkFolder, $true) } }
    catch { Write-Host "  Temp-Ordner nicht gelöscht (harmlos): $($run.WorkFolder)" -ForegroundColor DarkGray }
  }
  return [pscustomobject]@{
    File = [IO.Path]::GetFileName($SourcePath); Succeeded = $succeeded; Cancelled = [bool]$run.Cancelled; CheckOnly = [bool]$Options.CheckOnly
    RepairMode = $run.RepairMode; Duration = $run.Watch.Elapsed; LogPath = $run.LogPath
    Errors = @($script:findings | Where-Object { $_.Level -eq 'Error' }).Count
    Warnings = @($script:findings | Where-Object { $_.Level -eq 'Warning' }).Count
  }
}

# The arguments may hold a password, so the variable is emptied right after reading.
$rawArguments = $env:MDB_ARGS
$env:MDB_ARGS = ''
$options = ConvertFrom-Arguments (Split-ArgumentString $rawArguments)
if ($options.Help) { Show-Help; exit 0 }
if ($options.Errors.Count -gt 0) {
  foreach ($message in $options.Errors) { Write-Host "  $message" -ForegroundColor Red }
  Write-Host ''
  Show-Help
  exit 1
}
$interactive = -not $options.NoPause

Write-Host ''
Write-Host '  Access-Datenbank reparieren' -ForegroundColor Cyan
Write-Host '  ===========================' -ForegroundColor Cyan
Write-Host ''

$provider = Get-DatabaseProvider
$powerShell32 = "$env:SystemRoot\SysWOW64\WindowsPowerShell\v1.0\powershell.exe"
if (-not $provider) {
  if ([Environment]::Is64BitProcess -and (Test-Path -LiteralPath $powerShell32)) {
    # 32-bit Office/ACE or the built-in Jet 4.0 are only visible to 32-bit processes: rerun this script there.
    Write-Host '  Kein 64-Bit-Datenbanktreiber gefunden, starte 32-Bit-PowerShell …' -ForegroundColor DarkGray
    $env:MDB_ARGS = $rawArguments
    & $powerShell32 -NoProfile -ExecutionPolicy Bypass -Command "iex ([IO.File]::ReadAllText(`$env:MDB_SELF, [Text.Encoding]::UTF8))"
    $env:MDB_ARGS = ''
    exit $LASTEXITCODE
  }
  Write-Step '✕' 'Kein Access-Datenbanktreiber gefunden. Access oder die kostenlose "Microsoft Access Database Engine" installieren.' Red
  exit 1
}

$allInFolder = $false
if ($interactive -and -not $options.HasSwitches) { $allInFolder = Read-StartMenu $options (@($options.Paths).Count -gt 0) }
try {
  $selection = Select-SourceFiles $options $interactive $allInFolder
} catch {
  Write-Step '✕' $_.Exception.Message Red
  exit 1
}
if (@($selection.Paths).Count -eq 0 -and @($selection.Missing).Count -eq 0) { Write-Host 'Abgebrochen.'; exit 0 }

$dao = Get-DaoEngine
$results = New-Object Collections.Generic.List[object]
foreach ($path in $selection.Paths) {
  if (@($selection.Paths).Count -gt 1) {
    Write-Host ''
    Write-Host ('  ═══ Datei {0} von {1}: {2} ═══' -f ($results.Count + 1), @($selection.Paths).Count, (Split-Path -Leaf $path)) -ForegroundColor Cyan
  }
  $results.Add((@(Invoke-DatabaseRun $options $path $provider $dao $interactive))[-1])
}
if ($results.Count -gt 1 -or @($selection.Missing).Count -gt 0) { Write-Overview $results $selection.Missing }
exit (Get-ExitCode $results @($selection.Missing).Count)
