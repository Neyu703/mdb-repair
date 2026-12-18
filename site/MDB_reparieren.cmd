<# :
@echo off
rem Batch part: starts PowerShell with the rest of this file. No Python needed.
setlocal
set "MDB_SELF=%~f0"
set "MDB_ARGS=%*"
title Access-Datenbank reparieren
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -Command "iex ([IO.File]::ReadAllText($env:MDB_SELF, [Text.Encoding]::UTF8))"
echo.
pause
exit /b
#>

# Repairs an Access/Jet database that Access can no longer open ("... ist kein Index", compact fails).
# Main path: compact a copy with the Access engine (DAO), which keeps everything, then add the index Id
# the incident program expects. Fallback: rebuild tables, indexes, field properties, relationships and
# queries in a new file (forms, reports, macros and VBA cannot be carried over there).
# Both paths end with a row-by-row hash comparison against the original.

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }

$logLines = New-Object Collections.Generic.List[string]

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

function Format-Duration([TimeSpan]$Duration) {
  if ($Duration.TotalSeconds -lt 60) { return ('{0:0.0} s' -f $Duration.TotalSeconds) }
  return ('{0}:{1:00} min' -f [int][Math]::Floor($Duration.TotalMinutes), $Duration.Seconds)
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

# Outcome per file, for the summary at the end of a run.
$results = New-Object Collections.Generic.List[object]
function Add-Result([string]$File, [string]$Outcome, [string]$Way, [TimeSpan]$Duration) {
  $script:results.Add([pscustomobject]@{ File = $File; Outcome = $Outcome; Way = $Way; Duration = $Duration })
}

# Unattended runs (tests, scripts): MDB_ANSWER = ja/nein answers every risk question, MDB_MODE = 1/2/3 the start menu.
# Without a terminal and without these variables the safe answer applies: "nein" / mode 1.
function Test-Interactive { return -not [Console]::IsInputRedirected }

function Confirm-Risk([string]$Question) {
  $preset = "$env:MDB_ANSWER".Trim().ToLower()
  if ($preset -in 'ja', 'nein') { $answer = $preset }
  elseif (-not (Test-Interactive)) { $answer = 'nein' }
  else {
    $reply = ([string](Read-Host "$Question [J]a/[N]ein (Enter = Nein)")).Trim().ToLower()
    $answer = if ($reply -in 'j', 'ja') { 'ja' } else { 'nein' }
  }
  Write-Detail "Rückfrage: $Question → $answer"
  return $answer -eq 'ja'
}

# Returns $true to go on with a snapshot copy, $false to skip the file. Waiting ends when the lock file is gone, on Enter or after 2 minutes.
function Resolve-LockFile([string]$LockFile) {
  Write-Detail 'Sperrdatei vorhanden: Die Datei ist evtl. gerade geöffnet. Die Kopie wäre dann nur ein Schnappschuss.' Yellow
  $preset = "$env:MDB_ANSWER".Trim().ToLower()
  if ($preset -in 'ja', 'nein') { Write-Detail "Rückfrage Sperrdatei (trotzdem = ja) → $preset"; return $preset -eq 'ja' }
  if (-not (Test-Interactive)) { Write-Detail 'Keine Eingabe möglich → abbrechen'; return $false }
  while ($true) {
    $reply = ([string](Read-Host '[W]arten bis die Datei frei ist, [T]rotzdem (Schnappschuss) oder [A]bbrechen (Enter = Abbrechen)')).Trim().ToLower()
    if ($reply -in 't', 'trotzdem') { Write-Detail 'Rückfrage Sperrdatei → trotzdem'; return $true }
    if ($reply -in '', 'a', 'abbrechen') { Write-Detail 'Rückfrage Sperrdatei → abbrechen'; return $false }
    if ($reply -in 'w', 'warten') {
      Write-Host '  Warte auf das Ende der Sperre (Prüfung alle 3 s, Enter oder 2 min = abbrechen) …' -ForegroundColor DarkGray
      $deadline = (Get-Date).AddMinutes(2)
      while ((Get-Date) -lt $deadline) {
        if (-not (Test-Path -LiteralPath $LockFile)) { Write-Detail 'Die Sperrdatei ist weg.'; return $true }
        for ($tick = 0; $tick -lt 15; $tick++) {
          try { if ([Console]::KeyAvailable -and [Console]::ReadKey($true).Key -eq 'Enter') { Write-Detail 'Warten abgebrochen'; return $false } } catch { }
          Start-Sleep -Milliseconds 200
        }
      }
      Write-Detail 'Die Sperrdatei ist nach 2 Minuten noch da → abbrechen'
      return $false
    }
  }
}

# A wrong or missing password makes Jet/ACE fail with "Not a valid password" (HRESULT 0x80040E4D).
function Test-PasswordError($ErrorRecord) {
  $base = $ErrorRecord.Exception.GetBaseException()
  return ($base.Message -match 'Kennwort|password') -or ($base.HResult -eq -2147217843)
}

# MDB_PASSWORD is for unattended runs; the password is never written to the log or into messages.
function Read-DatabasePassword {
  if ($env:MDB_PASSWORD) { return $env:MDB_PASSWORD }
  if (-not (Test-Interactive)) { return '' }
  $secure = Read-Host 'Kennwort der Datenbank' -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

# Free bytes on the drive of a path; $null if unknown (UNC paths: DriveInfo does not work there).
function Get-FreeBytes([string]$Path) {
  $root = [IO.Path]::GetPathRoot($Path)
  if (-not $root -or $root.StartsWith('\\')) { return $null }
  try { return (New-Object IO.DriveInfo $root).AvailableFreeSpace } catch { return $null }
}

# Work copy, compacted copy and result need about 3x the source in %TEMP%, the result 1x in the target folder
# (all on one drive: 4x). Returns a message if there is not enough room, otherwise $null.
function Get-SpaceProblem([long]$Length, [string]$TargetFolder, [bool]$NeedTarget) {
  $reserve = 100MB
  $tempNeed = 3 * $Length + $reserve
  $targetNeed = if ($NeedTarget) { $Length + $reserve } else { 0 }
  $tempRoot = [IO.Path]::GetPathRoot($env:TEMP)
  if ($NeedTarget -and $tempRoot -eq [IO.Path]::GetPathRoot($TargetFolder)) { $tempNeed += $targetNeed; $targetNeed = 0 }
  $problems = @()
  foreach ($check in @{ Path = $env:TEMP; Need = $tempNeed; Label = 'Temp-Ordner' }, @{ Path = $TargetFolder; Need = $targetNeed; Label = 'Zielordner' }) {
    if ($check.Need -le 0) { continue }
    $free = Get-FreeBytes $check.Path
    if ($null -eq $free) { Write-Detail "Freier Platz im $($check.Label) nicht ermittelbar (Netzwerkpfad), Platzprüfung dafür übersprungen" }
    elseif ($free -lt $check.Need) { $problems += ('Zu wenig freier Platz im {0}: {1:N0} MB frei, {2:N0} MB nötig' -f $check.Label, ($free / 1MB), ($check.Need / 1MB)) }
    else { Write-Detail ('Platz im {0}: {1:N0} MB frei, {2:N0} MB nötig' -f $check.Label, ($free / 1MB), ($check.Need / 1MB)) }
  }
  return ($problems -join '; ')
}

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

# Paths from the command line: quoted if they contain spaces, several are possible.
function Get-ArgumentPaths {
  $paths = @()
  foreach ($match in [regex]::Matches("$env:MDB_ARGS", '"([^"]*)"|(\S+)')) {
    $argument = if ($match.Groups[1].Success) { $match.Groups[1].Value } else { $match.Groups[2].Value }
    if (-not $argument) { continue }
    if (Test-Path -LiteralPath $argument -PathType Leaf) { $paths += (Resolve-Path -LiteralPath $argument).ProviderPath }
    else { Write-Host "  Nicht gefunden: $argument" -ForegroundColor Yellow }
  }
  return $paths
}

# Start menu: 1 repair, 2 check only, 3 repair all databases in the folder (not offered if files were handed over).
function Select-Mode([bool]$FilesGiven) {
  $preset = "$env:MDB_MODE".Trim()
  if ($preset -in '1', '2', '3') { if ($FilesGiven -and $preset -eq '3') { return 1 } else { return [int]$preset } }
  if (-not (Test-Interactive)) { return 1 }
  Write-Host '  [1] Reparieren'
  Write-Host '  [2] Nur prüfen (es wird nichts repariert, nur ein Protokoll angelegt)'
  if (-not $FilesGiven) { Write-Host '  [3] Alle Datenbanken im Ordner reparieren' }
  Write-Host ''
  $valid = if ($FilesGiven) { '1', '2' } else { '1', '2', '3' }
  while ($true) {
    $answer = ([string](Read-Host 'Auswahl (Enter = 1)')).Trim()
    if (-not $answer) { return 1 }
    if ($answer -in $valid) { return [int]$answer }
    Write-Host '  Ungültige Eingabe.' -ForegroundColor Yellow
  }
}

function Select-SourceFile([string[]]$ArgumentPaths, [int]$Mode) {
  if ($ArgumentPaths.Count -gt 0) { return $ArgumentPaths }
  $folder = Split-Path -Parent $env:MDB_SELF
  $candidates = @(Get-ChildItem -LiteralPath $folder -File | Where-Object { $_.Extension -in '.mdb', '.accdb' -and $_.BaseName -notmatch '_repariert' } | Sort-Object Name)
  Write-Host "Datenbanken in $folder`n"
  for ($index = 0; $index -lt $candidates.Count; $index++) {
    Write-Host ("  [{0}] {1}  ({2:N1} MB, {3:dd.MM.yyyy HH:mm})" -f ($index + 1), $candidates[$index].Name, ($candidates[$index].Length / 1MB), $candidates[$index].LastWriteTime)
  }
  if ($candidates.Count -eq 0) { Write-Host '  (keine .mdb/.accdb in diesem Ordner)' }
  Write-Host ''
  if ($Mode -eq 3) { return $candidates.FullName }
  $prompt = if ($candidates.Count -eq 1) { 'Enter = [1] reparieren, oder andere Datei hier hineinziehen' } else { 'Nummer eingeben oder Datei hier hineinziehen (leer = abbrechen)' }
  while ($true) {
    $answer = ([string](Read-Host $prompt)).Trim().Trim('"')
    if (-not $answer -and $candidates.Count -eq 1) { return $candidates[0].FullName }
    if (-not $answer) { return $null }
    if ($answer -match '^\d+$' -and [int]$answer -ge 1 -and [int]$answer -le $candidates.Count) { return $candidates[[int]$answer - 1].FullName }
    if (Test-Path -LiteralPath $answer -PathType Leaf) { return (Resolve-Path -LiteralPath $answer).ProviderPath }
    Write-Host '  Ungültige Eingabe.' -ForegroundColor Yellow
  }
}

function Get-FreeTargetPath([string]$SourcePath) {
  $folder = Split-Path -Parent $SourcePath
  $baseName = [IO.Path]::GetFileNameWithoutExtension($SourcePath)
  $extension = [IO.Path]::GetExtension($SourcePath)
  $target = Join-Path $folder "${baseName}_repariert$extension"
  $counter = 1
  while (Test-Path -LiteralPath $target) {
    $counter++
    $target = Join-Path $folder "${baseName}_repariert_$counter$extension"
  }
  return $target
}

function Get-ConnectionString([string]$Provider, [string]$Path, [string]$Password, [bool]$ReadOnly) {
  $text = "Provider=$Provider;Data Source=$Path"
  if ($ReadOnly) { $text += ';Mode=Read' }
  if ($Password) { $text += ';Jet OLEDB:Database Password="' + ($Password -replace '"', '""') + '"' }
  return $text
}

function Open-Connection([string]$Provider, [string]$Path, [string]$Password = '', [switch]$ReadOnly) {
  $connection = New-Object -ComObject ADODB.Connection
  try { $connection.Open((Get-ConnectionString $Provider $Path $Password ([bool]$ReadOnly))) }
  catch {
    # A failed open (e.g. wrong password) must not keep the file locked
    [Runtime.InteropServices.Marshal]::ReleaseComObject($connection) | Out-Null
    throw
  }
  return $connection
}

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

function Test-AutoIncrement($Field) {
  try { return [bool]$Field.Properties.Item('ISAUTOINCREMENT').Value } catch { return $false }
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

function Open-NetConnection([string]$Provider, [string]$Path, [string]$Password = '', [switch]$ReadOnly) {
  $connection = New-Object Data.OleDb.OleDbConnection (Get-ConnectionString $Provider $Path $Password ([bool]$ReadOnly))
  $connection.Open()
  return $connection
}

# Opens the work copy twice (ADO for the schema, OleDb for the rows) with the password found so far.
function Open-SourceConnections {
  $script:sourceConnection = Open-Connection $provider $workSource -Password $sourcePassword -ReadOnly
  $script:sourceNet = Open-NetConnection $provider $workSource -Password $sourcePassword -ReadOnly
}

function Invoke-NetScalar($Connection, [string]$Sql) {
  $command = $Connection.CreateCommand()
  $command.CommandText = $Sql
  return $command.ExecuteScalar()
}

# Hot loops (row copy, row hashing) run as compiled C#: PowerShell itself is too slow to hand over
# 72 values per row. The C# compiler ships with Windows (.NET Framework), nothing to install.
# If compiling is blocked (e.g. locked-down PCs), the slower PowerShell fallback below is used.
$compiledHelpers = $true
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
    // Explicit column list: columns left out on the rebuild path must not appear in the values
    OleDbCommand select = source.CreateCommand();
    select.CommandText = "SELECT " + string.Join(", ", names) + " FROM [" + table + "]";
    reader = select.ExecuteReader();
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

  // One SHA-256 per row over all columns, sorted, so the comparison ignores row order.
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
}
'@
} catch {
  $compiledHelpers = $false
  $compileError = $_.Exception.Message
}

# PowerShell fallback with the same interface as MdbRowCopier (several times slower).
function New-PsRowCopier($SourceConnection, $TargetConnection, [string]$TableName, [string[]]$Columns, [int[]]$Types, [int[]]$Sizes, [byte[]]$Precisions, [byte[]]$Scales) {
  $select = $SourceConnection.CreateCommand()
  $select.CommandText = "SELECT $(($Columns | ForEach-Object { "[$_]" }) -join ', ') FROM [$TableName]"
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
  $reader.Close()
  $hashes.Sort([StringComparer]::Ordinal)
  return [pscustomobject]@{ Count = $hashes.Count; Rows = ($hashes -join ',') }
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
  return [pscustomobject]@{ Columns = ($columns -join ','); Count = $count; Rows = $rows }
}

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

# Rebuild path only: carries field properties, relationships and queries over with DAO.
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

# DAO connect string for password-protected files; the password never leaves memory.
function Get-DaoConnect([string]$Password) {
  if ($Password) { return ";pwd=$Password" }
  return ''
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

# Compacts a second copy, so the read connections on the first one cannot block it. Entries in MSysCompactError that
# the source did not have mean Jet dropped records: that counts as failure, so nothing is lost silently.
function Invoke-Compact {
  $compactSource = Join-Path $workFolder ('kompakt_quelle' + [IO.Path]::GetExtension($workSource))
  Copy-Item -LiteralPath $workSource -Destination $compactSource
  $before = Get-CompactErrors $daoEngine $compactSource $sourcePassword
  if ($sourcePassword) {
    # The target locale stays unchanged (sort order)
    $daoEngine.CompactDatabase($compactSource, $workTarget, [Type]::Missing, [Type]::Missing, (Get-DaoConnect $sourcePassword))
  } else {
    $daoEngine.CompactDatabase($compactSource, $workTarget)
  }
  # Depending on the engine the compacted file keeps the password or not: try without first
  $script:targetPassword = ''
  try { $after = Get-CompactErrors $daoEngine $workTarget '' }
  catch {
    if (-not $sourcePassword) { throw }
    $script:targetPassword = $sourcePassword
    $after = Get-CompactErrors $daoEngine $workTarget $sourcePassword
  }
  $dropped = 0
  foreach ($key in $after.Keys) {
    $new = $after[$key] - [int]$before[$key]
    if ($new -le 0) { continue }
    $table, $description = $key -split "`t", 2
    Write-Detail "Tabelle ${table}: $new Datensätze verworfen ($description)" Yellow
    $dropped += $new
  }
  if ($dropped -gt 0) { throw "Beim Komprimieren hat die Access-Engine $dropped beschädigte Datensätze verworfen (MSysCompactError)." }
  Write-Detail 'Alles bleibt erhalten: Tabellen, Indizes, Feldeigenschaften, Abfragen, Beziehungen, Formulare, Berichte, Makros, VBA'
  return ('{0:N1} MB' -f ((Get-Item -LiteralPath $workTarget).Length / 1MB))
}

# What the rebuild path cannot carry over. Also fills $skippedColumns (columns without a Jet type).
function Get-RebuildLosses {
  $losses = @()
  if ($daoEngine) {
    try {
      $database = $daoEngine.OpenDatabase($workSource, $false, $true, (Get-DaoConnect $sourcePassword))
      try { $lost = Get-LostObjects $database } finally { $database.Close() }
      if ($lost) { $losses += $lost }
    } catch { $losses += 'Formulare, Berichte, Makros, VBA (nicht prüfbar)' }
  } elseif ($linkedTables.Count -gt 0) { $losses += "$($linkedTables.Count) verknüpfte Tabellen" }
  $script:skippedColumns = @()
  foreach ($tableName in $tableNames) { $script:skippedColumns += (Get-ColumnPlan $sourceConnection $tableName).Skipped }
  if ($skippedColumns.Count -gt 0) { $losses += 'Spalten ohne passenden Typ: ' + (($skippedColumns | ForEach-Object { "$($_.Table).$($_.Column)" }) -join ', ') }
  return $losses
}

# Skipped file: reason into the log, outcome into the summary. The caller does the `continue`.
function Skip-File([string]$Outcome, [string]$Reason) {
  Write-Step '✕' $Reason Yellow
  Save-Log $earlyLogPath | Out-Null
  Add-Result $sourceName $Outcome $wayLabel $totalWatch.Elapsed
}

# --- main ---------------------------------------------------------------------------------------

Write-Host ''
Write-Host '  Access-Datenbank reparieren' -ForegroundColor Cyan
Write-Host '  ===========================' -ForegroundColor Cyan
Write-Host ''

$provider = Get-DatabaseProvider
$powerShell32 = "$env:SystemRoot\SysWOW64\WindowsPowerShell\v1.0\powershell.exe"
if (-not $provider) {
  if ([Environment]::Is64BitProcess -and (Test-Path -LiteralPath $powerShell32)) {
    # 32-bit Office/ACE or the built-in Jet 4.0 are only visible to 32-bit processes: rerun this script there.
    # The environment (MDB_ARGS, MDB_MODE, ...) is inherited.
    Write-Host '  Kein 64-Bit-Datenbanktreiber gefunden, starte 32-Bit-PowerShell …' -ForegroundColor DarkGray
    & $powerShell32 -NoProfile -ExecutionPolicy Bypass -Command "iex ([IO.File]::ReadAllText(`$env:MDB_SELF, [Text.Encoding]::UTF8))"
    exit $LASTEXITCODE
  }
  Write-Step '✕' 'Kein Access-Datenbanktreiber gefunden. Access oder die kostenlose "Microsoft Access Database Engine" installieren.' Red
  exit 1
}

$argumentPaths = @(Get-ArgumentPaths)
$mode = Select-Mode ($argumentPaths.Count -gt 0)
$checkOnly = $mode -eq 2
$sourcePaths = @(Select-SourceFile $argumentPaths $mode | Where-Object { $_ })
if ($sourcePaths.Count -eq 0) { Write-Host 'Abgebrochen.'; exit 0 }
$daoEngine = Get-DaoEngine

# One pass per file. A foreach at script level creates no scope, so the $script: variables of the steps stay visible.
$fileNumber = 0
foreach ($sourcePath in $sourcePaths) {
  $fileNumber++
  $logLines.Clear()
  $totalWatch = [Diagnostics.Stopwatch]::StartNew()
  $sourceName = Split-Path -Leaf $sourcePath
  $outcome = $null
  $repairMode = $null
  $wayLabel = if ($checkOnly) { 'prüfen' } else { '-' }
  $sourceFolder = Split-Path -Parent $sourcePath
  $baseName = [IO.Path]::GetFileNameWithoutExtension($sourcePath)
  $earlyLogPath = Join-Path $sourceFolder $(if ($checkOnly) { "${baseName}_pruefung.log" } else { "${baseName}_reparatur_fehler.log" })
  if ($sourcePaths.Count -gt 1) {
    Write-Host ''
    Write-Host ("  ===== Datenbank {0} von {1}: {2} =====" -f $fileNumber, $sourcePaths.Count, $sourceName) -ForegroundColor Cyan
  }

  if ($provider -like 'Microsoft.Jet.*' -and [IO.Path]::GetExtension($sourcePath) -eq '.accdb') {
    Write-Step '✕' '.accdb-Dateien brauchen Access oder die "Microsoft Access Database Engine", der Windows-eigene Treiber kann nur .mdb.' Red
    Add-Result $sourceName 'übersprungen' $wayLabel $totalWatch.Elapsed
    continue
  }
  try {
    $probe = Join-Path $sourceFolder ('.schreibtest_' + [Guid]::NewGuid().ToString('N'))
    [IO.File]::WriteAllText($probe, '')
    [IO.File]::Delete($probe)
  } catch {
    Write-Step '✕' "Im Ordner der Datenbank darf nicht geschrieben werden: $sourceFolder. Datenbank in einen beschreibbaren Ordner kopieren." Red
    Add-Result $sourceName 'übersprungen' $wayLabel $totalWatch.Elapsed
    continue
  }
  $targetPath = $null
  $logPath = Join-Path $sourceFolder "${baseName}_pruefung.log"
  if (-not $checkOnly) {
    $targetPath = Get-FreeTargetPath $sourcePath
    $logPath = [IO.Path]::ChangeExtension($targetPath, '.log')
  }
  $isAccdb = [IO.Path]::GetExtension($sourcePath) -eq '.accdb'
  $workFolder = Join-Path $env:TEMP ('mdb_reparatur_' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
  $workSource = Join-Path $workFolder ('quelle' + [IO.Path]::GetExtension($sourcePath))
  $workTarget = Join-Path $workFolder ('ziel' + [IO.Path]::GetExtension($sourcePath))
  $sourceInfo = Get-Item -LiteralPath $sourcePath

  Write-Host ''
  Write-Step '•' "Quelle:  $sourcePath"
  Write-Detail ('{0:N1} MB, zuletzt geändert {1:dd.MM.yyyy HH:mm:ss}' -f ($sourceInfo.Length / 1MB), $sourceInfo.LastWriteTime)
  if ($checkOnly) { Write-Step '•' 'Modus:   Nur prüfen (es wird keine reparierte Datei angelegt)' }
  else { Write-Step '•' "Ziel:    $targetPath" }
  Write-Step '•' ('Treiber: {0}, PowerShell {1} ({2}), Windows {3}' -f $provider, $PSVersionTable.PSVersion, $(if ([Environment]::Is64BitProcess) { '64 Bit' } else { '32 Bit' }), [Environment]::OSVersion.Version)
  if ($daoEngine) { Write-Step '•' "Access-Engine: DAO $($daoEngine.Version)" }
  else { Write-Step '•' 'Access-Engine (DAO) nicht gefunden: nur Neuaufbau der Tabellen möglich' Yellow }
  if ($compiledHelpers) { Write-Step '•' 'Kopiermodus: schnell (kompiliert)' }
  else { Write-Step '•' "Kopiermodus: langsam (PowerShell), Kompilieren nicht möglich: $compileError" Yellow }
  $lockFile = [IO.Path]::ChangeExtension($sourcePath, $(if ($isAccdb) { '.laccdb' } else { '.ldb' }))
  if ((Test-Path -LiteralPath $lockFile) -and -not (Resolve-LockFile $lockFile)) {
    Skip-File 'abgebrochen' 'Abgebrochen: Die Datei ist gesperrt (Sperrdatei vorhanden).'
    continue
  }
  if ($sourceInfo.Length -ge 1.8GB) {
    Write-Detail ('Die Datei ist {0:N2} GB groß; Jet-Dateien sind auf 2 GB begrenzt, die Reparatur kann scheitern.' -f ($sourceInfo.Length / 1GB)) Yellow
    if (-not (Confirm-Risk 'Trotzdem versuchen?')) {
      Skip-File 'abgebrochen' 'Abgebrochen: Die Datei ist fast an der 2-GB-Grenze.'
      continue
    }
  }
  $spaceProblem = Get-SpaceProblem $sourceInfo.Length $sourceFolder (-not $checkOnly)
  if ($spaceProblem) {
    Skip-File 'übersprungen' "Zu wenig Platz: $spaceProblem"
    continue
  }
  Write-Host ''

  $sourceConnection = $null
  $targetConnection = $null
  $sourceNet = $null
  $targetNet = $null
  $succeeded = $false
  $sourcePassword = ''
  $targetPassword = ''
  $tableNames = @()
  $indexes = @()
  $linkedTables = @()
  $skippedColumns = @()
  try {
    New-Item -ItemType Directory -Path $workFolder | Out-Null

    Invoke-Step 'Arbeitskopie anlegen (Original bleibt unverändert)' {
      Write-Detail "Arbeitsordner: $workFolder"
      Copy-Item -LiteralPath $sourcePath -Destination $workSource
      $originalHash = (Get-FileHash -LiteralPath $sourcePath).Hash
      $copyHash = (Get-FileHash -LiteralPath $workSource).Hash
      Write-Detail "SHA-256 Original: $originalHash"
      Write-Detail "SHA-256 Kopie:    $copyHash"
      if ($copyHash -ne $originalHash) { throw 'Kopie weicht vom Original ab (wird die Datei gerade beschrieben?).' }
      'Prüfsumme gleich'
    }

    Invoke-Step 'Datei öffnen und Inhalt lesen' {
      try { Open-SourceConnections } catch {
        if (-not (Test-PasswordError $_)) { throw }
        Write-Detail 'Die Datenbank ist durch ein Kennwort geschützt.' Yellow
        foreach ($connection in $script:sourceNet, $script:sourceConnection) { if ($connection) { try { $connection.Close() } catch { } } }
        $script:sourcePassword = Read-DatabasePassword
        if (-not $script:sourcePassword) { throw 'Es wurde kein Kennwort eingegeben.' }
        try { Open-SourceConnections } catch {
          if (Test-PasswordError $_) { throw 'Das Kennwort ist falsch.' }
          throw
        }
      }
      Write-Detail 'Datei lässt sich mit dem Treiber öffnen'
      $script:tableNames = @(Get-TableNames $script:sourceConnection)
      if ($script:tableNames.Count -eq 0) { throw 'Keine lesbaren Tabellen gefunden.' }
      foreach ($tableName in $script:tableNames) {
        $rowCount = Invoke-NetScalar $script:sourceNet "SELECT COUNT(*) FROM [$tableName]"
        Write-Detail "Tabelle $tableName`: $rowCount Zeilen"
      }
      try {
        $script:linkedTables = @(Get-LinkedTables $script:sourceConnection)
        foreach ($link in $script:linkedTables) { Write-Detail "Verknüpfte Tabelle $($link.Name) ($($link.Type)): enthält keine eigenen Daten und wird nicht geprüft" Yellow }
      } catch { Write-Detail "Verknüpfte Tabellen nicht lesbar: $($_.Exception.Message)" Yellow }
      try {
        $script:indexes = @(Get-Indexes $script:sourceConnection | Where-Object { $script:tableNames -contains $_.Table })
        foreach ($group in ($script:indexes | Group-Object Table, Name)) {
          $first = $group.Group[0]
          $kind = if ($first.Primary) { 'Primärschlüssel' } elseif ($first.Unique) { 'eindeutig' } else { 'mit Duplikaten' }
          Write-Detail ("Index {0}.{1} [{2}] ({3})" -f $first.Table, $first.Name, (($group.Group | Sort-Object Position | ForEach-Object Column) -join ', '), $kind)
        }
        if ($script:indexes.Count -eq 0) { Write-Detail 'Keine Indizes gefunden' }
      } catch { Write-Detail "Indizes nicht lesbar: $($_.Exception.Message)" Yellow }
      try {
        $queryCount = Get-QueryCount $script:sourceConnection
        Write-Detail "$queryCount Abfragen gefunden"
      } catch { Write-Detail "Abfragen nicht lesbar: $($_.Exception.Message)" Yellow }
      $linkedNote = if ($script:linkedTables.Count -gt 0) { ", $($script:linkedTables.Count) verknüpft" } else { '' }
      "$($script:tableNames.Count) Tabellen$linkedNote`: $($script:tableNames -join ', ')"
    }

    if ($checkOnly) {
      # Check only: read everything, trial compact into %TEMP% (result discarded), then a verdict. Nothing is written next to the original.
      $unreadable = @()
      foreach ($tableName in $tableNames) {
        try { Invoke-Step "Lesen: $tableName" { $print = Get-TableFingerprint $sourceNet $tableName; "alle $($print.Count) Zeilen lesbar" } }
        catch { $unreadable += $tableName }
      }
      $compactError = $null
      if ($daoEngine) {
        try { Invoke-Step 'Probe-Komprimierung (Ergebnis wird verworfen)' { Invoke-Compact } }
        catch {
          $compactError = $_.Exception.Message
          Write-Detail "Die Access-Engine kann die Datei nicht reparieren: $compactError" Yellow
        }
        if (Test-Path -LiteralPath $workTarget) { [IO.File]::Delete($workTarget) }
      } else { $compactError = 'Die Access-Engine (DAO) ist nicht verfügbar.' }
      $losses = @(Get-RebuildLosses)
      Write-Host ''
      if ($unreadable.Count -gt 0) {
        $verdict = "nicht lesbar: Tabellen $($unreadable -join ', ')"; $outcome = 'Fehler'; $color = 'Red'
      } elseif (-not $compactError) {
        $verdict = 'Hauptweg klappt, nichts geht verloren'; $outcome = 'ok'; $color = 'Green'; $repairMode = 'compact'
      } else {
        $lossText = if ($losses.Count -gt 0) { $losses -join '; ' } else { 'nichts Bekanntes' }
        $verdict = "nur Notfallweg, verliert: $lossText"; $outcome = 'Notfallweg'; $color = 'Yellow'; $repairMode = 'rebuild'
      }
      Write-Step $(if ($outcome -eq 'Fehler') { '✕' } else { '✓' }) "Urteil: $verdict" $color
      $succeeded = $outcome -ne 'Fehler'
      $wayLabel = "prüfen: $repairMode"
      continue
    }

    # Main path: the Access engine's own compact keeps everything (forms, reports, VBA, queries, relationships, field properties)
    $repairMode = 'rebuild'
    if ($daoEngine) {
      try {
        Invoke-Step 'Mit der Access-Engine reparieren (wie „Komprimieren und reparieren“)' { Invoke-Compact }
        $repairMode = 'compact'
      } catch {
        Write-Detail "Die Access-Engine kann die Datei nicht reparieren: $($_.Exception.Message)" Yellow
        Write-Detail 'Weiter mit dem Neuaufbau der Tabellen (Notfallweg).' Yellow
        if (Test-Path -LiteralPath $workTarget) { [IO.File]::Delete($workTarget) }
      }
    } else {
      Write-Detail 'Die Access-Engine (DAO) ist nicht verfügbar, nur der Neuaufbau der Tabellen ist möglich.' Yellow
    }

    if ($repairMode -eq 'rebuild') {
      $targetPassword = ''
      $losses = @(Get-RebuildLosses)
      if ($losses.Count -gt 0) {
        Write-Step '!' 'Auf dem Notfallweg gehen verloren:' Yellow
        foreach ($loss in $losses) { Write-Detail $loss Yellow }
        if (-not (Confirm-Risk 'Trotzdem mit Verlust reparieren?')) {
          $outcome = 'abgebrochen'
          Write-Step '✕' 'Abgebrochen: Der Notfallweg wurde abgelehnt. Es wurde keine _repariert-Datei angelegt.' Yellow
          continue
        }
      }

      Invoke-Step 'Neue leere Datenbank anlegen' {
        $engineType = if ($isAccdb) { 6 } else { 5 }
        $catalog = New-Object -ComObject ADOX.Catalog
        $catalog.Create("Provider=$provider;Data Source=$workTarget;Jet OLEDB:Engine Type=$engineType") | Out-Null
        $catalog.ActiveConnection.Close()
        $script:targetNet = Open-NetConnection $provider $workTarget
        if ($isAccdb) { 'Format .accdb' } else { 'Format .mdb (Jet 4)' }
      }

      foreach ($tableName in $tableNames) {
        Invoke-Step "Tabelle $tableName kopieren" { "$(Copy-Table $sourceConnection $sourceNet $targetNet $tableName) Zeilen" }
      }
      $targetNet.Close(); $targetNet = $null

      Invoke-Step 'Indizes übernehmen' {
        $script:targetConnection = Open-Connection $provider $workTarget
        $created = 0
        foreach ($group in ($indexes | Group-Object Table, Name)) {
          $first = $group.Group[0]
          $skippedIndexColumns = @($group.Group | Where-Object { $column = $_.Column; $script:skippedColumns | Where-Object { $_.Table -eq $first.Table -and $_.Column -eq $column } })
          if ($skippedIndexColumns.Count -gt 0) {
            Write-Detail "Index $($first.Table).$($first.Name) nicht übernommen: enthält eine ausgelassene Spalte" Yellow
            continue
          }
          $columnList = ($group.Group | Sort-Object Position | ForEach-Object { "[$($_.Column)]" }) -join ', '
          $unique = if ($first.Unique -and -not $first.Primary) { 'UNIQUE ' } else { '' }
          $primary = if ($first.Primary) { ' WITH PRIMARY' } else { '' }
          $script:targetConnection.Execute("CREATE ${unique}INDEX [$($first.Name)] ON [$($first.Table)] ($columnList)$primary") | Out-Null
          Write-Detail "übernommen: $($first.Table).$($first.Name) $columnList"
          $created++
        }
        $script:targetConnection.Close(); $script:targetConnection = $null
        "$created übernommen"
      }

      if ($daoEngine) {
        Invoke-Step 'Feldeigenschaften, Beziehungen und Abfragen übernehmen' {
          $counts = Copy-DaoMetadata $daoEngine $workSource $workTarget $sourcePassword
          Write-Detail "$($counts.Properties) Eigenschaften, $($counts.Relations) Beziehungen, $($counts.Queries) Abfragen, $($counts.Links) verknüpfte Tabellen übernommen"
          if ($counts.Failed -gt 0) { Write-Detail "$($counts.Failed) Einträge nicht übernommen (siehe oben)" Yellow }
          if ($counts.Lost) { Write-Detail "Nicht übertragbar, fehlen in der reparierten Datei: $($counts.Lost)" Yellow }
          else { Write-Detail 'Keine Formulare, Berichte, Makros oder VBA-Module, es fehlt nichts.' }
          'fertig'
        }
      } else {
        $missing = 'Feldeigenschaften, Beziehungen, Abfragen, Formulare, Berichte, Makros und VBA'
        if ($linkedTables.Count -gt 0) { $missing += " sowie $($linkedTables.Count) verknüpfte Tabellen" }
        Write-Detail "Ohne Access-Engine fehlen $missing." Yellow
      }
    }

    # Known case STOER2000.mdb: the incident program expects index "Id" on STOERUNG.ID; Access then reports "Id ist kein Index"
    if ($tableNames -contains 'STOERUNG') {
      Invoke-Step 'Index Id für STOERUNG prüfen' {
        $script:targetConnection = Open-Connection $provider $workTarget -Password $targetPassword
        $hasIdIndex = @(Get-Indexes $script:targetConnection) | Where-Object { $_.Table -eq 'STOERUNG' -and $_.Name -eq 'Id' }
        $result = if ($hasIdIndex) { 'vorhanden' } else {
          try {
            $script:targetConnection.Execute('CREATE INDEX [Id] ON STOERUNG ([ID])') | Out-Null
            Write-Detail 'Der Index Id auf STOERUNG.ID fehlte, das Störungsprogramm erwartet ihn.'
            'neu angelegt'
          } catch {
            Write-Detail "Index Id nicht anlegbar (keine Spalte ID?): $($_.Exception.Message)" Yellow
            'nicht möglich'
          }
        }
        $script:targetConnection.Close(); $script:targetConnection = $null
        $result
      }
    }

    # The rebuilt file has no password; it is set again before the checks, so they open the final file
    if ($sourcePassword -and -not $targetPassword) {
      Invoke-Step 'Kennwort der Datenbank wieder setzen' {
        try {
          if (-not $daoEngine) { throw 'Die Access-Engine (DAO) ist nicht verfügbar.' }
          $database = $daoEngine.OpenDatabase($workTarget, $true, $false)
          try { $database.NewPassword('', $sourcePassword) } finally { $database.Close() }
          $script:targetPassword = $sourcePassword
          'gesetzt'
        } catch {
          Write-Detail 'Das Kennwort konnte nicht gesetzt werden. Die reparierte Datei hat kein Kennwort, in Access neu setzen (Datei > Mit Kennwort verschlüsseln).' Yellow
          'nicht gesetzt'
        }
      }
    }

    $targetNet = Open-NetConnection $provider $workTarget -Password $targetPassword -ReadOnly
    foreach ($tableName in $tableNames) {
      Invoke-Step "Prüfen: $tableName" {
        $excluded = @($skippedColumns | Where-Object { $_.Table -eq $tableName } | ForEach-Object Column)
        $sourcePrint = Get-TableFingerprint $sourceNet $tableName $excluded
        $targetPrint = Get-TableFingerprint $targetNet $tableName $excluded
        if ($sourcePrint.Columns -cne $targetPrint.Columns) { throw "Spalten von $tableName weichen ab." }
        Write-Detail 'Spaltennamen und -typen gleich'
        if ($sourcePrint.Count -ne $targetPrint.Count) { throw "Zeilenzahl von $tableName weicht ab ($($sourcePrint.Count) / $($targetPrint.Count))." }
        Write-Detail "Zeilenzahl gleich ($($sourcePrint.Count))"
        if ($sourcePrint.Rows -cne $targetPrint.Rows) { throw "Inhalt von $tableName weicht ab." }
        Write-Detail 'Prüfsumme jeder Zeile über alle Spalten gleich (Reihenfolge egal)'
        "alle $($sourcePrint.Count) Zeilen identisch"
      }
    }
    $targetNet.Close(); $targetNet = $null
    $sourceNet.Close(); $sourceNet = $null
    $sourceConnection.Close(); $sourceConnection = $null

    Invoke-Step 'Reparierte Datei ablegen' {
      Copy-Item -LiteralPath $workTarget -Destination $targetPath
      Write-Detail ('Original {0:N1} MB → neu {1:N1} MB (wird nach "Komprimieren und reparieren" in Access kleiner)' -f ($sourceInfo.Length / 1MB), ((Get-Item -LiteralPath $targetPath).Length / 1MB))
      $targetPath
    }

    $succeeded = $true
    Write-Host ''
    Write-Step '✓' ("Fertig in {0}" -f (Format-Duration $totalWatch.Elapsed)) Green
    if ($repairMode -eq 'compact') { Write-Detail 'Repariert mit der Access-Engine: Es ist alles erhalten geblieben.' Green }
    else {
      Write-Detail 'Repariert per Neuaufbau (Notfallweg): Was nicht übertragbar war, steht oben gelb.' Yellow
      if ($skippedColumns.Count -gt 0) { Write-Detail ('Ausgelassene Spalten, fehlen in der reparierten Datei: ' + (($skippedColumns | ForEach-Object { "$($_.Table).$($_.Column)" }) -join ', ')) Yellow }
    }
    if ($targetPassword) { Write-Detail 'Die reparierte Datei ist weiterhin durch das Kennwort geschützt.' }
    Write-Detail 'Tipp: in Access einmal "Datenbanktools > Datenbank komprimieren und reparieren" ausführen.'
    Write-Detail 'Schreibt ein Programm weiter ins Original, fehlen in der Kopie alle späteren Einträge.'
  } catch {
    Write-Host ''
    if ($checkOnly) {
      $outcome = 'Fehler'
      Write-Step '✕' "Urteil: nicht lesbar: $($_.Exception.Message)" Red
    } else {
      Write-Step '✕' "Fehler: $($_.Exception.Message)" Red
      Write-Detail "Stelle: $($_.InvocationInfo.PositionMessage -replace '\s+', ' ')" Red
      Write-Detail 'Es wurde keine _repariert-Datei angelegt. Das Original ist unverändert.' Red
    }
  } finally {
    foreach ($connection in $targetNet, $sourceNet, $targetConnection, $sourceConnection) {
      if ($connection) { try { $connection.Close() } catch { } }
    }
    if (-not $succeeded -and -not $checkOnly) { $logPath = $earlyLogPath }
    if (Save-Log $logPath) { Write-Host "`n  Protokoll gespeichert: $logPath" -ForegroundColor DarkGray }
    # Pooled OLE DB sessions and unreleased COM objects can still hold the files (seen with passwords)
    [Data.OleDb.OleDbConnection]::ReleaseObjectPool()
    [GC]::Collect(); [GC]::WaitForPendingFinalizers()
    # Remove-Item fails on 8.3 short TEMP paths (e.g. HE57C~1.NGU); the .NET call does not.
    try { if ([IO.Directory]::Exists($workFolder)) { [IO.Directory]::Delete($workFolder, $true) } }
    catch { Write-Host "  Temp-Ordner nicht gelöscht (harmlos): $workFolder" -ForegroundColor DarkGray }
    if (-not $outcome) { $outcome = if ($succeeded) { 'ok' } else { 'Fehler' } }
    if (-not $checkOnly) { $wayLabel = if ($repairMode -eq 'compact') { 'Hauptweg' } elseif ($repairMode -eq 'rebuild') { 'Notfallweg' } else { '-' } }
    Add-Result $sourceName $outcome $wayLabel $totalWatch.Elapsed
  }
}

if ($results.Count -gt 1) {
  Write-Host ''
  Write-Host '  Zusammenfassung' -ForegroundColor Cyan
  foreach ($row in $results) {
    $color = switch ($row.Outcome) { 'ok' { 'Green' } 'Fehler' { 'Red' } default { 'Yellow' } }
    Write-Host ('  {0,-12} {1,-40} {2,-18} {3}' -f $row.Outcome, $row.File, $row.Way, (Format-Duration $row.Duration)) -ForegroundColor $color
  }
}
$failed = @($results | Where-Object { $_.Outcome -in 'Fehler', 'übersprungen' })
if ($failed.Count -gt 0) { exit 1 } else { exit 0 }
