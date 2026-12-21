# Checks public/MDB_reparieren.cmd without Windows or Access: encoding and CRLF, PowerShell syntax,
# constructs that Windows PowerShell 5.1 does not know, and the pure helper functions (arguments,
# file header, connection strings, fingerprint comparison).
# Run: pwsh -NoProfile -File scripts/test-script.ps1   (also works with Windows PowerShell 5.1; UTF-8 with BOM for 5.1)
# Exit code 0 = everything passed, 1 = at least one check failed.
$ErrorActionPreference = 'Stop'
$scriptPath = Join-Path $PSScriptRoot '../public/MDB_reparieren.cmd'
$failures = New-Object Collections.Generic.List[string]
$passed = 0

function Assert-Equal($Expected, $Actual, [string]$Name) {
  $expectedText = ($Expected | ForEach-Object { "$_" }) -join '|'
  $actualText = ($Actual | ForEach-Object { "$_" }) -join '|'
  if ($expectedText -ceq $actualText) { $script:passed++ }
  else { $script:failures.Add("${Name}: erwartet '$expectedText', erhalten '$actualText'") }
}

# --- file format --------------------------------------------------------------------------------
$bytes = [IO.File]::ReadAllBytes($scriptPath)
$text = (New-Object Text.UTF8Encoding $false, $true).GetString($bytes)  # throws on invalid UTF-8
Assert-Equal $false ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) 'kein BOM'
Assert-Equal 0 ([regex]::Matches($text, '(?<!\r)\n').Count) 'nur CRLF-Zeilenenden'
Assert-Equal $false ($text.Contains([string][char]0xFFFD)) 'kein U+FFFD'

# --- syntax and PowerShell 5.1 compatibility ----------------------------------------------------
$tokens = $null
$parseErrors = $null
$ast = [Management.Automation.Language.Parser]::ParseInput($text, [ref]$tokens, [ref]$parseErrors)
Assert-Equal 0 $parseErrors.Count 'Parserfehler'
foreach ($parseError in $parseErrors) { $failures.Add("Parser: $($parseError.Message) (Zeile $($parseError.Extent.StartLineNumber))") }
$newSyntax = $ast.FindAll({
    param($node)
    $typeName = $node.GetType().Name
    ($typeName -in 'TernaryExpressionAst', 'PipelineChainAst') -or
    ($typeName -eq 'BinaryExpressionAst' -and "$($node.Operator)" -eq 'QuestionQuestion') -or
    ($typeName -eq 'AssignmentStatementAst' -and "$($node.Operator)" -eq 'QuestionQuestionEquals') -or
    ($typeName -eq 'MemberExpressionAst' -and $node.PSObject.Properties['NullConditional'] -and $node.NullConditional) -or
    ($typeName -eq 'CommandParameterAst' -and $node.ParameterName -eq 'Parallel')
  }, $true)
Assert-Equal 0 @($newSyntax).Count 'keine Syntax nach PowerShell 5.1'
foreach ($node in $newSyntax) { $failures.Add("PS-5.1-fremd: '$($node.Extent.Text)' (Zeile $($node.Extent.StartLineNumber))") }

# --- pure functions -----------------------------------------------------------------------------
# Defines selected top-level functions of the script here; the main flow is not run.
$wanted = 'Split-ArgumentString', 'ConvertFrom-Arguments', 'Get-ModeName', 'Get-OptionsSummary', 'ConvertFrom-DatabaseHeader',
  'Get-ExtensionHint', 'ConvertTo-ConnectionValue', 'Get-ConnectionString', 'Get-DaoConnect', 'Test-PasswordError',
  'Get-OpenErrorHint', 'Compare-TableFingerprint', 'Get-FreeTargetPath', 'Resolve-OutputFolder', 'Format-Size', 'Format-Duration',
  'Resolve-GivenPaths', 'Get-RunOutcome', 'Get-ExitCode'
$definitions = $ast.FindAll({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] }, $false)
foreach ($definition in $definitions) {
  if ($definition.Name -in $wanted) { . ([scriptblock]::Create($definition.Extent.Text)) }
}
foreach ($name in $wanted) { Assert-Equal $true ([bool](Get-Command $name -CommandType Function -ErrorAction SilentlyContinue)) "Funktion $name vorhanden" }

# Arguments
Assert-Equal @() @(Split-ArgumentString '') 'leere Argumente'
Assert-Equal @('C:\a b\x.mdb', '/ziel:D:\out dir\', '/pruefen') @(Split-ArgumentString '"C:\a b\x.mdb"  /ziel:"D:\out dir\" /pruefen') 'Anführungszeichen'
Assert-Equal @('/kennwort:a;b c') @(Split-ArgumentString '/kennwort:"a;b c"') 'Kennwort mit Sonderzeichen'

$parsed = ConvertFrom-Arguments (Split-ArgumentString '"C:\x.mdb" /PRUEFEN /notfall /ohneindex /ziel:D:\out /kennwort:geheim /ohnepause')
Assert-Equal @('C:\x.mdb') $parsed.Paths 'Pfad'
Assert-Equal @($true, $true, $true, $true, $true) @($parsed.CheckOnly, $parsed.ForceRebuild, $parsed.SkipIndexFix, $parsed.NoPause, $parsed.HasSwitches) 'Schalter'
Assert-Equal 'D:\out' $parsed.TargetFolder 'Zielordner'
Assert-Equal 'geheim' $parsed.Password 'Kennwort'
Assert-Equal 0 $parsed.Errors.Count 'keine Fehler'
$parsed = ConvertFrom-Arguments (Split-ArgumentString 'C:\a b.mdb')
Assert-Equal @('C:\a', 'b.mdb') $parsed.Paths 'Pfad ohne Anführungszeichen in Teilen'
Assert-Equal $false $parsed.HasSwitches 'nur Pfad, keine Schalter'
Assert-Equal $true (ConvertFrom-Arguments @('/?')).Help 'Hilfe /?'
Assert-Equal $true (ConvertFrom-Arguments @('/hilfe')).Help 'Hilfe /hilfe'
Assert-Equal 1 (ConvertFrom-Arguments @('/foo')).Errors.Count 'unbekannter Schalter'
Assert-Equal 1 (ConvertFrom-Arguments @('/ziel:')).Errors.Count 'Ziel ohne Wert'
Assert-Equal 1 (ConvertFrom-Arguments @('/pruefen:ja')).Errors.Count 'Schalter mit unerwartetem Wert'
$summary = (Get-OptionsSummary (ConvertFrom-Arguments @('/kennwort:geheim', '/notfall')) $true) -join ' '
Assert-Equal $false ($summary -like '*geheim*') 'Kennwort nie in der Zusammenfassung'
Assert-Equal $true ($summary -like '*Notfallweg*') 'Modus in der Zusammenfassung'
Assert-Equal 'nur prüfen' (Get-ModeName (ConvertFrom-Arguments @('/pruefen', '/notfall'))) 'Prüfen hat Vorrang'

# File header
function New-Header([string]$Signature, [int]$Version) {
  $bytes = New-Object byte[] 64
  [Text.Encoding]::ASCII.GetBytes($Signature).CopyTo($bytes, 4)
  $bytes[0x14] = [byte]$Version
  return ,$bytes
}
$header = ConvertFrom-DatabaseHeader (New-Header 'Standard Jet DB' 1) (4096 * 10)
Assert-Equal @($true, 'Jet', 1, 4096, $false, $false) @($header.Valid, $header.Engine, $header.Version, $header.PageSize, $header.IsAce, $header.Truncated) 'Jet 4'
$header = ConvertFrom-DatabaseHeader (New-Header 'Standard Jet DB' 0) (2048 * 3)
Assert-Equal @(2048, $false) @($header.PageSize, $header.Truncated) 'Jet 3 mit 2048-Byte-Seiten'
$header = ConvertFrom-DatabaseHeader (New-Header 'Standard ACE DB' 5) (4096 * 10 + 100)
Assert-Equal @($true, $true, $true) @($header.Valid, $header.IsAce, $header.Truncated) 'ACE 16 abgeschnitten'
Assert-Equal 'ACE 16 (Access 2016 oder neuer)' $header.Format 'ACE-16-Name'
Assert-Equal $false (ConvertFrom-DatabaseHeader (New-Header 'Kein Access DB!' 1) 8192).Valid 'falsche Signatur'
Assert-Equal $false (ConvertFrom-DatabaseHeader ([byte[]]@(0, 1, 2)) 3).Valid 'zu kurz'
Assert-Equal $true ((Get-ExtensionHint (ConvertFrom-DatabaseHeader (New-Header 'Standard ACE DB' 2) 8192) '.mdb') -like '*ACE*') 'ACE mit .mdb'
Assert-Equal '' (Get-ExtensionHint (ConvertFrom-DatabaseHeader (New-Header 'Standard Jet DB' 1) 8192) '.mdb') 'Jet mit .mdb'

# Connection strings and errors
Assert-Equal 'C:\Temp\x.mdb' (ConvertTo-ConnectionValue 'C:\Temp\x.mdb') 'Pfad bleibt unverändert'
Assert-Equal "C:\O'Brien\x.mdb" (ConvertTo-ConnectionValue "C:\O'Brien\x.mdb") 'Apostroph in der Mitte bleibt'
Assert-Equal '"a;b"' (ConvertTo-ConnectionValue 'a;b') 'Semikolon in Anführungszeichen'
Assert-Equal "'a;`"b'" (ConvertTo-ConnectionValue 'a;"b') 'doppeltes Anführungszeichen in einfachen'
Assert-Equal '"a;""''b"' (ConvertTo-ConnectionValue "a;`"'b") 'beide Anführungszeichen verdoppelt'
Assert-Equal 'Provider=P;Data Source=C:\x.mdb;Mode=Read' (Get-ConnectionString 'P' 'C:\x.mdb' -ReadOnly) 'ohne Kennwort'
Assert-Equal 'Provider=P;Data Source=C:\x.mdb;Jet OLEDB:Database Password=geheim' (Get-ConnectionString 'P' 'C:\x.mdb' -Password 'geheim') 'mit Kennwort'
Assert-Equal ';pwd=geheim' (Get-DaoConnect 'geheim') 'DAO-Kennwort'
Assert-Equal '' (Get-DaoConnect '') 'DAO ohne Kennwort'
Assert-Equal $true (Test-PasswordError 'Kein gültiges Kennwort.') 'Kennwortfehler deutsch'
Assert-Equal $true (Test-PasswordError 'Not a valid password.') 'Kennwortfehler englisch'
Assert-Equal $true ((Get-OpenErrorHint 'Not a valid password.' $false) -like '*/kennwort:*') 'Hinweis auf /kennwort'
Assert-Equal $true ((Get-OpenErrorHint 'Not a valid password.' $true) -like '*stimmt nicht*') 'Hinweis falsches Kennwort'
Assert-Equal $true ((Get-OpenErrorHint 'Nicht erkanntes Datenbankformat' $false) -like '*beschädigt*') 'Hinweis Format'
Assert-Equal '' (Get-OpenErrorHint 'irgendwas' $false) 'kein Hinweis'

# Fingerprints
$print = [pscustomobject]@{ Columns = 'ID:Int32'; Count = 2; Digest = 'abc' }
Assert-Equal '' (Compare-TableFingerprint $print $print 'T') 'gleiche Fingerabdrücke'
Assert-Equal $true ((Compare-TableFingerprint $print ([pscustomobject]@{ Columns = 'ID:Int32'; Count = 3; Digest = 'abc' }) 'T') -like '*Zeilenzahl*') 'Zeilenzahl weicht ab'
Assert-Equal $true ((Compare-TableFingerprint $print ([pscustomobject]@{ Columns = 'ID:Int32'; Count = 2; Digest = 'abd' }) 'T') -like '*Inhalt*') 'Inhalt weicht ab'
Assert-Equal $true ((Compare-TableFingerprint $print ([pscustomobject]@{ Columns = 'Id:Int32'; Count = 2; Digest = 'abc' }) 'T') -like '*Spalten*') 'Spaltenname Groß/klein'

# Paths
$temp = Join-Path ([IO.Path]::GetTempPath()) ('mdb_test_' + [Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($temp)
try {
  Assert-Equal (Join-Path $temp 'db_repariert.mdb') (Get-FreeTargetPath $temp 'db' '_repariert' '.mdb') 'erster freier Name'
  [IO.File]::WriteAllText((Join-Path $temp 'db_repariert.mdb'), '')
  Assert-Equal (Join-Path $temp 'db_repariert_2.mdb') (Get-FreeTargetPath $temp 'db' '_repariert' '.mdb') 'hochgezählt'
  $source = Join-Path $temp 'db.mdb'
  Assert-Equal $temp (Resolve-OutputFolder $source '') 'ohne /ziel neben dem Original'
  Assert-Equal (Join-Path $temp 'aus') (Resolve-OutputFolder $source 'aus') '/ziel relativ zum Ordner der Datenbank'
} finally { [IO.Directory]::Delete($temp, $true) }
Assert-Equal '1.5 MB' ((Format-Size 1.5MB) -replace ',', '.') 'Größe MB'

# Several files: each path is its own run, unquoted paths with blanks are joined as a last resort
$temp = Join-Path ([IO.Path]::GetTempPath()) ('mdb_test_' + [Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($temp)
try {
  $first = Join-Path $temp 'eins.mdb'
  $second = Join-Path $temp 'zwei.mdb'
  $spaced = Join-Path $temp 'drei vier.mdb'
  foreach ($file in $first, $second, $spaced) { [IO.File]::WriteAllText($file, '') }
  $given = Resolve-GivenPaths @($first, $second)
  Assert-Equal @($first, $second) $given.Found 'zwei Dateien einzeln'
  Assert-Equal 0 @($given.Missing).Count 'nichts fehlt'
  $given = Resolve-GivenPaths @($first, (Join-Path $temp 'nicht da.mdb'))
  Assert-Equal @($first) $given.Found 'eine gefunden'
  Assert-Equal @((Join-Path $temp 'nicht da.mdb')) $given.Missing 'eine fehlt'
  $parts = @((Join-Path $temp 'drei'), 'vier.mdb')
  $given = Resolve-GivenPaths $parts
  Assert-Equal @($spaced) $given.Found 'Pfad mit Leerzeichen ohne Anführungszeichen'
  Assert-Equal 0 @($given.Missing).Count 'zusammengesetzter Pfad fehlt nicht'
  $given = Resolve-GivenPaths @($first, $spaced)
  Assert-Equal @($first, $spaced) $given.Found 'Pfad mit Leerzeichen in Anführungszeichen'
} finally { [IO.Directory]::Delete($temp, $true) }

# Outcome and exit code over several files
function New-Result([bool]$Succeeded, [bool]$CheckOnly, [string]$RepairMode, [int]$Errors, [int]$Warnings, [bool]$Cancelled = $false) {
  return [pscustomobject]@{ Succeeded = $Succeeded; CheckOnly = $CheckOnly; RepairMode = $RepairMode; Errors = $Errors; Warnings = $Warnings; Cancelled = $Cancelled }
}
$compacted = New-Result $true $false 'compact' 0 0
$rebuilt = New-Result $true $false 'rebuild' 0 2
$failed = New-Result $false $false '' 1 0
$declined = New-Result $false $false 'rebuild' 0 1 $true
$checkFine = New-Result $true $true '' 0 0
$checkWarn = New-Result $true $true '' 0 1
$checkBad = New-Result $true $true '' 2 0
Assert-Equal 'repariert' (Get-RunOutcome $compacted) 'Ergebnis Hauptweg'
Assert-Equal 'repariert (Notfallweg)' (Get-RunOutcome $rebuilt) 'Ergebnis Notfallweg'
Assert-Equal 'fehlgeschlagen' (Get-RunOutcome $failed) 'Ergebnis Fehler'
Assert-Equal 'abgebrochen' (Get-RunOutcome $declined) 'Ergebnis abgelehnt'
Assert-Equal 'Prüfung: in Ordnung' (Get-RunOutcome $checkFine) 'Ergebnis Prüfung ok'
Assert-Equal 'Prüfung: Warnungen' (Get-RunOutcome $checkWarn) 'Ergebnis Prüfung Warnungen'
Assert-Equal 'Prüfung: Fehler gefunden' (Get-RunOutcome $checkBad) 'Ergebnis Prüfung Fehler'
Assert-Equal 0 (Get-ExitCode @($compacted, $rebuilt, $checkWarn) 0) 'Exit 0'
Assert-Equal 1 (Get-ExitCode @($compacted, $failed) 0) 'Exit 1 bei Fehlschlag'
Assert-Equal 1 (Get-ExitCode @($declined) 0) 'Exit 1 bei Abbruch'
Assert-Equal 1 (Get-ExitCode @($compacted) 1) 'Exit 1 bei fehlender Datei'
Assert-Equal 2 (Get-ExitCode @($compacted, $checkBad) 0) 'Exit 2 bei Prüfungsfehlern'
Assert-Equal 1 (Get-ExitCode @($failed, $checkBad) 0) 'Fehlschlag geht vor Prüfungsfehler'

Write-Host ("{0} Prüfungen bestanden, {1} fehlgeschlagen" -f $passed, $failures.Count)
foreach ($failure in $failures) { Write-Host "  FEHLER $failure" -ForegroundColor Red }
if ($failures.Count -gt 0) { exit 1 }
exit 0
