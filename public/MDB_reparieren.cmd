<# :
@echo off
rem Batch part: starts PowerShell with the rest of this file. No Python needed.
setlocal
set "MDB_SELF=%~f0"
set "MDB_ARG=%~1"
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

function Select-SourceFile {
  if ($env:MDB_ARG -and (Test-Path -LiteralPath $env:MDB_ARG -PathType Leaf)) { return (Resolve-Path -LiteralPath $env:MDB_ARG).ProviderPath }
  $folder = Split-Path -Parent $env:MDB_SELF
  $candidates = @(Get-ChildItem -LiteralPath $folder -File | Where-Object { $_.Extension -in '.mdb', '.accdb' -and $_.BaseName -notmatch '_repariert' } | Sort-Object Name)
  Write-Host "Datenbanken in $folder`n"
  for ($index = 0; $index -lt $candidates.Count; $index++) {
    Write-Host ("  [{0}] {1}  ({2:N1} MB, {3:dd.MM.yyyy HH:mm})" -f ($index + 1), $candidates[$index].Name, ($candidates[$index].Length / 1MB), $candidates[$index].LastWriteTime)
  }
  if ($candidates.Count -eq 0) { Write-Host '  (keine .mdb/.accdb in diesem Ordner)' }
  Write-Host ''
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

function Open-Connection([string]$Provider, [string]$Path, [switch]$ReadOnly) {
  $connection = New-Object -ComObject ADODB.Connection
  $mode = if ($ReadOnly) { ';Mode=Read' } else { '' }
  $connection.Open("Provider=$Provider;Data Source=$Path$mode")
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
    default { throw "Spalte [$($Field.Name)] hat den unbekannten ADO-Typ $($Field.Type)." }
  }
  return "[$($Field.Name)] $typeName"
}

function Open-NetConnection([string]$Provider, [string]$Path, [switch]$ReadOnly) {
  $mode = if ($ReadOnly) { ';Mode=Read' } else { '' }
  $connection = New-Object Data.OleDb.OleDbConnection "Provider=$Provider;Data Source=$Path$mode"
  $connection.Open()
  return $connection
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

  // One SHA-256 per row over all columns, sorted, so the comparison ignores row order.
  public static string RowHashes(OleDbConnection connection, string table, out int count) {
    OleDbCommand command = connection.CreateCommand();
    command.CommandText = "SELECT * FROM [" + table + "]";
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

function Get-RowHashesPs($Connection, [string]$TableName) {
  $command = $Connection.CreateCommand()
  $command.CommandText = "SELECT * FROM [$TableName]"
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
  $schemaSet = New-Object -ComObject ADODB.Recordset
  $schemaSet.Open("SELECT * FROM [$TableName] WHERE 1=0", $SourceSchemaConnection, 0, 1)
  $fields = @(for ($column = 0; $column -lt $schemaSet.Fields.Count; $column++) { $schemaSet.Fields.Item($column) })
  $definitions = @($fields | ForEach-Object { Get-ColumnDefinition $_ })
  $create = $TargetConnection.CreateCommand()
  $create.CommandText = "CREATE TABLE [$TableName] ($($definitions -join ', '))"
  $create.ExecuteNonQuery() | Out-Null
  $typeSummary = ($definitions | ForEach-Object { ($_ -replace '^\[[^\]]*\] ', '') -replace '\(.*$', '' } | Group-Object | Sort-Object Count -Descending | ForEach-Object { "$($_.Count)× $($_.Name)" }) -join ', '
  Write-Detail "Tabelle angelegt: $($fields.Count) Spalten ($typeSummary)"
  $counterColumns = @($definitions | Where-Object { $_ -like '* COUNTER' })
  if ($counterColumns.Count -gt 0) { Write-Detail "AutoWert-Spalten (Werte werden 1:1 übernommen): $($counterColumns -replace ' COUNTER', '' -join ', ')" }

  $columnNames = [string[]]@($fields | ForEach-Object { [string]$_.Name })
  $types = [int[]]@($fields | ForEach-Object { [int]$_.Type })
  $sizes = [int[]]@($fields | ForEach-Object { if ([int]$_.Type -in 202, 130, 204, 128) { [int]$_.DefinedSize } else { 0 } })
  $precisions = [byte[]]@($fields | ForEach-Object { [byte]$_.Precision })
  $scales = [byte[]]@($fields | ForEach-Object { [byte]$_.NumericScale })
  $schemaSet.Close()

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

function Get-TableFingerprint($Connection, [string]$TableName) {
  $command = $Connection.CreateCommand()
  $command.CommandText = "SELECT * FROM [$TableName] WHERE 1=0"
  $reader = $command.ExecuteReader()
  $columns = for ($column = 0; $column -lt $reader.FieldCount; $column++) { "$($reader.GetName($column)):$($reader.GetFieldType($column).Name)" }
  $reader.Close()
  if ($compiledHelpers) {
    $count = 0
    $rows = [MdbRowCopier]::RowHashes($Connection, $TableName, [ref]$count)
  } else {
    $hashes = Get-RowHashesPs $Connection $TableName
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

# Rebuild path only: carries field properties, relationships and queries over with DAO.
function Copy-DaoMetadata($Engine, [string]$SourcePath, [string]$TargetPath) {
  $counts = [pscustomobject]@{ Properties = 0; Relations = 0; Queries = 0; Failed = 0; Lost = '' }
  $source = $Engine.OpenDatabase($SourcePath, $false, $true)
  $target = $Engine.OpenDatabase($TargetPath, $true, $false)
  try {
    foreach ($sourceTable in $source.TableDefs) {
      if ($sourceTable.Name -like 'MSys*' -or $sourceTable.Name -like '~*') { continue }
      $targetTable = $target.TableDefs.Item($sourceTable.Name)
      Copy-DaoProperties $target $sourceTable $targetTable $sourceTable.Name $counts
      foreach ($sourceField in $sourceTable.Fields) {
        Copy-DaoProperties $target $sourceField $targetTable.Fields.Item($sourceField.Name) "$($sourceTable.Name).$($sourceField.Name)" $counts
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
    # Forms, reports, macros and modules live in Access's own storage, which only the compact path keeps
    $lost = foreach ($container in 'Forms', 'Reports', 'Scripts', 'Modules') {
      try { $count = $source.Containers.Item($container).Documents.Count } catch { $count = 0 }
      if ($count -gt 0) { "$count $(@{ Forms = 'Formulare'; Reports = 'Berichte'; Scripts = 'Makros'; Modules = 'VBA-Module' }[$container])" }
    }
    $counts.Lost = @($lost) -join ', '
  } finally {
    $target.Close()
    $source.Close()
  }
  return $counts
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
    Write-Host '  Kein 64-Bit-Datenbanktreiber gefunden, starte 32-Bit-PowerShell …' -ForegroundColor DarkGray
    & $powerShell32 -NoProfile -ExecutionPolicy Bypass -Command "iex ([IO.File]::ReadAllText(`$env:MDB_SELF, [Text.Encoding]::UTF8))"
    exit $LASTEXITCODE
  }
  Write-Step '✕' 'Kein Access-Datenbanktreiber gefunden. Access oder die kostenlose "Microsoft Access Database Engine" installieren.' Red
  exit 1
}

$sourcePath = Select-SourceFile
if (-not $sourcePath) { Write-Host 'Abgebrochen.'; exit 0 }
if ($provider -like 'Microsoft.Jet.*' -and [IO.Path]::GetExtension($sourcePath) -eq '.accdb') {
  Write-Step '✕' '.accdb-Dateien brauchen Access oder die "Microsoft Access Database Engine", der Windows-eigene Treiber kann nur .mdb.' Red
  exit 1
}
try {
  $probe = Join-Path (Split-Path -Parent $sourcePath) ('.schreibtest_' + [Guid]::NewGuid().ToString('N'))
  [IO.File]::WriteAllText($probe, '')
  [IO.File]::Delete($probe)
} catch {
  Write-Step '✕' "Im Ordner der Datenbank darf nicht geschrieben werden: $(Split-Path -Parent $sourcePath). Datenbank in einen beschreibbaren Ordner kopieren." Red
  exit 1
}
$targetPath = Get-FreeTargetPath $sourcePath
$logPath = [IO.Path]::ChangeExtension($targetPath, '.log')
$isAccdb = [IO.Path]::GetExtension($sourcePath) -eq '.accdb'
$workFolder = Join-Path $env:TEMP ('mdb_reparatur_' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
$workSource = Join-Path $workFolder ('quelle' + [IO.Path]::GetExtension($sourcePath))
$workTarget = Join-Path $workFolder ('ziel' + [IO.Path]::GetExtension($sourcePath))
$totalWatch = [Diagnostics.Stopwatch]::StartNew()
$sourceInfo = Get-Item -LiteralPath $sourcePath

Write-Host ''
Write-Step '•' "Quelle:  $sourcePath"
Write-Detail ('{0:N1} MB, zuletzt geändert {1:dd.MM.yyyy HH:mm:ss}' -f ($sourceInfo.Length / 1MB), $sourceInfo.LastWriteTime)
$lockFile = [IO.Path]::ChangeExtension($sourcePath, $(if ($isAccdb) { '.laccdb' } else { '.ldb' }))
if (Test-Path -LiteralPath $lockFile) { Write-Detail 'Sperrdatei vorhanden: Die Datei ist evtl. gerade geöffnet. Die Kopie ist dann ein Schnappschuss.' Yellow }
Write-Step '•' "Ziel:    $targetPath"
Write-Step '•' ('Treiber: {0}, PowerShell {1} ({2}), Windows {3}' -f $provider, $PSVersionTable.PSVersion, $(if ([Environment]::Is64BitProcess) { '64 Bit' } else { '32 Bit' }), [Environment]::OSVersion.Version)
$daoEngine = Get-DaoEngine
if ($daoEngine) { Write-Step '•' "Access-Engine: DAO $($daoEngine.Version)" }
else { Write-Step '•' 'Access-Engine (DAO) nicht gefunden: nur Neuaufbau der Tabellen möglich' Yellow }
if ($compiledHelpers) { Write-Step '•' 'Kopiermodus: schnell (kompiliert)' }
else { Write-Step '•' "Kopiermodus: langsam (PowerShell), Kompilieren nicht möglich: $compileError" Yellow }
Write-Host ''

$sourceConnection = $null
$targetConnection = $null
$sourceNet = $null
$targetNet = $null
$succeeded = $false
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

  $tableNames = @()
  $indexes = @()
  Invoke-Step 'Datei öffnen und Inhalt lesen' {
    $script:sourceConnection = Open-Connection $provider $workSource -ReadOnly
    $script:sourceNet = Open-NetConnection $provider $workSource -ReadOnly
    Write-Detail 'Datei lässt sich mit dem Treiber öffnen'
    $script:tableNames = @(Get-TableNames $script:sourceConnection)
    if ($script:tableNames.Count -eq 0) { throw 'Keine lesbaren Tabellen gefunden.' }
    foreach ($tableName in $script:tableNames) {
      $rowCount = Invoke-NetScalar $script:sourceNet "SELECT COUNT(*) FROM [$tableName]"
      Write-Detail "Tabelle $tableName`: $rowCount Zeilen"
    }
    try {
      $script:indexes = @(Get-Indexes $script:sourceConnection)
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
    "$($script:tableNames.Count) Tabellen: $($script:tableNames -join ', ')"
  }

  # Main path: the Access engine's own compact keeps everything (forms, reports, VBA, queries, relationships, field properties)
  $repairMode = 'rebuild'
  if ($daoEngine) {
    try {
      Invoke-Step 'Mit der Access-Engine reparieren (wie „Komprimieren und reparieren“)' {
        # Compact a second copy, so the read connections on the first one cannot block it
        $compactSource = Join-Path $workFolder ('kompakt_quelle' + [IO.Path]::GetExtension($sourcePath))
        Copy-Item -LiteralPath $workSource -Destination $compactSource
        $daoEngine.CompactDatabase($compactSource, $workTarget)
        Write-Detail 'Alles bleibt erhalten: Tabellen, Indizes, Feldeigenschaften, Abfragen, Beziehungen, Formulare, Berichte, Makros, VBA'
        '{0:N1} MB' -f ((Get-Item -LiteralPath $workTarget).Length / 1MB)
      }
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
        $counts = Copy-DaoMetadata $daoEngine $workSource $workTarget
        Write-Detail "$($counts.Properties) Eigenschaften, $($counts.Relations) Beziehungen, $($counts.Queries) Abfragen übernommen"
        if ($counts.Failed -gt 0) { Write-Detail "$($counts.Failed) Einträge nicht übernommen (siehe oben)" Yellow }
        if ($counts.Lost) { Write-Detail "Nicht übertragbar, fehlen in der reparierten Datei: $($counts.Lost)" Yellow }
        else { Write-Detail 'Keine Formulare, Berichte, Makros oder VBA-Module, es fehlt nichts.' }
        'fertig'
      }
    } else {
      Write-Detail 'Ohne Access-Engine fehlen Feldeigenschaften, Beziehungen, Abfragen, Formulare, Berichte, Makros und VBA.' Yellow
    }
  }

  # Known case STOER2000.mdb: the incident program expects index "Id" on STOERUNG.ID; Access then reports "Id ist kein Index"
  if ($tableNames -contains 'STOERUNG') {
    Invoke-Step 'Index Id für STOERUNG prüfen' {
      $script:targetConnection = Open-Connection $provider $workTarget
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

  $targetNet = Open-NetConnection $provider $workTarget -ReadOnly
  foreach ($tableName in $tableNames) {
    Invoke-Step "Prüfen: $tableName" {
      $sourcePrint = Get-TableFingerprint $sourceNet $tableName
      $targetPrint = Get-TableFingerprint $targetNet $tableName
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
  else { Write-Detail 'Repariert per Neuaufbau (Notfallweg): Was nicht übertragbar war, steht oben gelb.' Yellow }
  Write-Detail 'Tipp: in Access einmal "Datenbanktools > Datenbank komprimieren und reparieren" ausführen.'
  Write-Detail 'Schreibt ein Programm weiter ins Original, fehlen in der Kopie alle späteren Einträge.'
} catch {
  Write-Host ''
  Write-Step '✕' "Fehler: $($_.Exception.Message)" Red
  Write-Detail "Stelle: $($_.InvocationInfo.PositionMessage -replace '\s+', ' ')" Red
  Write-Detail 'Es wurde keine _repariert-Datei angelegt. Das Original ist unverändert.' Red
} finally {
  foreach ($connection in $targetNet, $sourceNet, $targetConnection, $sourceConnection) {
    if ($connection) { try { $connection.Close() } catch { } }
  }
  if (-not $succeeded) { $logPath = Join-Path (Split-Path -Parent $sourcePath) ('{0}_reparatur_fehler.log' -f [IO.Path]::GetFileNameWithoutExtension($sourcePath)) }
  if (Save-Log $logPath) { Write-Host "`n  Protokoll gespeichert: $logPath" -ForegroundColor DarkGray }
  # Remove-Item fails on 8.3 short TEMP paths (e.g. HE57C~1.NGU); the .NET call does not.
  try { if ([IO.Directory]::Exists($workFolder)) { [IO.Directory]::Delete($workFolder, $true) } }
  catch { Write-Host "  Temp-Ordner nicht gelöscht (harmlos): $workFolder" -ForegroundColor DarkGray }
}
if ($succeeded) { exit 0 } else { exit 1 }
