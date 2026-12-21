# Checks public/MDB_repair.cmd without Windows or Access: encoding and CRLF, PowerShell syntax,
# constructs that Windows PowerShell 5.1 does not know, and the pure helper functions (arguments,
# file header, connection strings, fingerprint comparison).
# Run: pwsh -NoProfile -File scripts/test-script.ps1   (also works with Windows PowerShell 5.1; UTF-8 with BOM for 5.1)
# Exit code 0 = everything passed, 1 = at least one check failed.
$ErrorActionPreference = 'Stop'
$scriptPath = Join-Path $PSScriptRoot '../public/MDB_repair.cmd'
$failures = New-Object Collections.Generic.List[string]
$passed = 0

function Assert-Equal($Expected, $Actual, [string]$Name) {
  $expectedText = ($Expected | ForEach-Object { "$_" }) -join '|'
  $actualText = ($Actual | ForEach-Object { "$_" }) -join '|'
  if ($expectedText -ceq $actualText) { $script:passed++ }
  else { $script:failures.Add("${Name}: expected '$expectedText', got '$actualText'") }
}

# --- file format --------------------------------------------------------------------------------
$bytes = [IO.File]::ReadAllBytes($scriptPath)
$text = (New-Object Text.UTF8Encoding $false, $true).GetString($bytes)  # throws on invalid UTF-8
Assert-Equal $false ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) 'no BOM'
Assert-Equal 0 ([regex]::Matches($text, '(?<!\r)\n').Count) 'CRLF line endings only'
Assert-Equal $false ($text.Contains([string][char]0xFFFD)) 'no U+FFFD'

# --- syntax and PowerShell 5.1 compatibility ----------------------------------------------------
$tokens = $null
$parseErrors = $null
$ast = [Management.Automation.Language.Parser]::ParseInput($text, [ref]$tokens, [ref]$parseErrors)
Assert-Equal 0 $parseErrors.Count 'parser errors'
foreach ($parseError in $parseErrors) { $failures.Add("Parser: $($parseError.Message) (line $($parseError.Extent.StartLineNumber))") }
$newSyntax = $ast.FindAll({
    param($node)
    $typeName = $node.GetType().Name
    ($typeName -in 'TernaryExpressionAst', 'PipelineChainAst') -or
    ($typeName -eq 'BinaryExpressionAst' -and "$($node.Operator)" -eq 'QuestionQuestion') -or
    ($typeName -eq 'AssignmentStatementAst' -and "$($node.Operator)" -eq 'QuestionQuestionEquals') -or
    ($typeName -eq 'MemberExpressionAst' -and $node.PSObject.Properties['NullConditional'] -and $node.NullConditional) -or
    ($typeName -eq 'CommandParameterAst' -and $node.ParameterName -eq 'Parallel')
  }, $true)
Assert-Equal 0 @($newSyntax).Count 'no syntax beyond PowerShell 5.1'
foreach ($node in $newSyntax) { $failures.Add("not PS 5.1: '$($node.Extent.Text)' (line $($node.Extent.StartLineNumber))") }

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
foreach ($name in $wanted) { Assert-Equal $true ([bool](Get-Command $name -CommandType Function -ErrorAction SilentlyContinue)) "function $name present" }

# Arguments
Assert-Equal @() @(Split-ArgumentString '') 'empty arguments'
Assert-Equal @('C:\a b\x.mdb', '/target:D:\out dir\', '/check') @(Split-ArgumentString '"C:\a b\x.mdb"  /target:"D:\out dir\" /check') 'double quotes'
Assert-Equal @('/password:a;b c') @(Split-ArgumentString '/password:"a;b c"') 'password with special characters'

$parsed = ConvertFrom-Arguments (Split-ArgumentString '"C:\x.mdb" /CHECK /fallback /noindex /target:D:\out /password:secret /nopause')
Assert-Equal @('C:\x.mdb') $parsed.Paths 'path'
Assert-Equal @($true, $true, $true, $true, $true) @($parsed.CheckOnly, $parsed.ForceRebuild, $parsed.SkipIndexFix, $parsed.NoPause, $parsed.HasSwitches) 'switches'
Assert-Equal 'D:\out' $parsed.TargetFolder 'target folder'
Assert-Equal 'secret' $parsed.Password 'password'
Assert-Equal 0 $parsed.Errors.Count 'no errors'
$parsed = ConvertFrom-Arguments (Split-ArgumentString 'C:\a b.mdb')
Assert-Equal @('C:\a', 'b.mdb') $parsed.Paths 'path without quotes in parts'
Assert-Equal $false $parsed.HasSwitches 'only a path, no switches'
Assert-Equal $true (ConvertFrom-Arguments @('/?')).Help 'help /?'
Assert-Equal $true (ConvertFrom-Arguments @('/help')).Help 'help /help'
Assert-Equal 1 (ConvertFrom-Arguments @('/foo')).Errors.Count 'unknown switch'
Assert-Equal 1 (ConvertFrom-Arguments @('/target:')).Errors.Count 'target without a value'
Assert-Equal 1 (ConvertFrom-Arguments @('/check:yes')).Errors.Count 'switch with an unexpected value'
$summary = (Get-OptionsSummary (ConvertFrom-Arguments @('/password:secret', '/fallback')) $true) -join ' '
Assert-Equal $false ($summary -like '*secret*') 'password never in the summary'
Assert-Equal $true ($summary -like '*fallback*') 'mode in the summary'
Assert-Equal 'check only' (Get-ModeName (ConvertFrom-Arguments @('/check', '/fallback'))) 'check takes precedence'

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
Assert-Equal @(2048, $false) @($header.PageSize, $header.Truncated) 'Jet 3 with 2048-byte pages'
$header = ConvertFrom-DatabaseHeader (New-Header 'Standard ACE DB' 5) (4096 * 10 + 100)
Assert-Equal @($true, $true, $true) @($header.Valid, $header.IsAce, $header.Truncated) 'ACE 16 truncated'
Assert-Equal 'ACE 16 (Access 2016 or newer)' $header.Format 'ACE 16 name'
Assert-Equal $false (ConvertFrom-DatabaseHeader (New-Header 'Not Access DB!!' 1) 8192).Valid 'wrong signature'
Assert-Equal $false (ConvertFrom-DatabaseHeader ([byte[]]@(0, 1, 2)) 3).Valid 'too short'
Assert-Equal $true ((Get-ExtensionHint (ConvertFrom-DatabaseHeader (New-Header 'Standard ACE DB' 2) 8192) '.mdb') -like '*ACE*') 'ACE with .mdb'
Assert-Equal '' (Get-ExtensionHint (ConvertFrom-DatabaseHeader (New-Header 'Standard Jet DB' 1) 8192) '.mdb') 'Jet with .mdb'

# Connection strings and errors
Assert-Equal 'C:\Temp\x.mdb' (ConvertTo-ConnectionValue 'C:\Temp\x.mdb') 'path stays unchanged'
Assert-Equal "C:\O'Brien\x.mdb" (ConvertTo-ConnectionValue "C:\O'Brien\x.mdb") 'apostrophe in the middle stays'
Assert-Equal '"a;b"' (ConvertTo-ConnectionValue 'a;b') 'semicolon in double quotes'
Assert-Equal "'a;`"b'" (ConvertTo-ConnectionValue 'a;"b') 'double quote inside single quotes'
Assert-Equal '"a;""''b"' (ConvertTo-ConnectionValue "a;`"'b") 'both quote kinds doubled'
Assert-Equal 'Provider=P;Data Source=C:\x.mdb;Mode=Read' (Get-ConnectionString 'P' 'C:\x.mdb' -ReadOnly) 'without password'
Assert-Equal 'Provider=P;Data Source=C:\x.mdb;Jet OLEDB:Database Password=secret' (Get-ConnectionString 'P' 'C:\x.mdb' -Password 'secret') 'with password'
Assert-Equal ';pwd=secret' (Get-DaoConnect 'secret') 'DAO password'
Assert-Equal '' (Get-DaoConnect '') 'DAO without password'
Assert-Equal $true (Test-PasswordError 'Kein gültiges Kennwort.') 'password error, German engine'
Assert-Equal $true (Test-PasswordError 'Not a valid password.') 'password error, English engine'
Assert-Equal $true ((Get-OpenErrorHint 'Not a valid password.' $false) -like '*/password:*') 'hint about /password'
Assert-Equal $true ((Get-OpenErrorHint 'Not a valid password.' $true) -like '*is wrong*') 'hint wrong password'
Assert-Equal $true ((Get-OpenErrorHint 'Nicht erkanntes Datenbankformat' $false) -like '*damaged*') 'hint format (German engine message)'
Assert-Equal '' (Get-OpenErrorHint 'irgendwas' $false) 'no hint'

# Fingerprints
$print = [pscustomobject]@{ Columns = 'ID:Int32'; Count = 2; Digest = 'abc' }
Assert-Equal '' (Compare-TableFingerprint $print $print 'T') 'same fingerprints'
Assert-Equal $true ((Compare-TableFingerprint $print ([pscustomobject]@{ Columns = 'ID:Int32'; Count = 3; Digest = 'abc' }) 'T') -like '*Row count*') 'row count differs'
Assert-Equal $true ((Compare-TableFingerprint $print ([pscustomobject]@{ Columns = 'ID:Int32'; Count = 2; Digest = 'abd' }) 'T') -like '*Content*') 'content differs'
Assert-Equal $true ((Compare-TableFingerprint $print ([pscustomobject]@{ Columns = 'Id:Int32'; Count = 2; Digest = 'abc' }) 'T') -like '*Columns*') 'column name case'

# Paths
$temp = Join-Path ([IO.Path]::GetTempPath()) ('mdb_test_' + [Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($temp)
try {
  Assert-Equal (Join-Path $temp 'db_repaired.mdb') (Get-FreeTargetPath $temp 'db' '_repaired' '.mdb') 'first free name'
  [IO.File]::WriteAllText((Join-Path $temp 'db_repaired.mdb'), '')
  Assert-Equal (Join-Path $temp 'db_repaired_2.mdb') (Get-FreeTargetPath $temp 'db' '_repaired' '.mdb') 'counted up'
  $source = Join-Path $temp 'db.mdb'
  Assert-Equal $temp (Resolve-OutputFolder $source '') 'without /target next to the original'
  Assert-Equal (Join-Path $temp 'out') (Resolve-OutputFolder $source 'out') '/target relative to the database folder'
} finally { [IO.Directory]::Delete($temp, $true) }
Assert-Equal '1.5 MB' ((Format-Size 1.5MB) -replace ',', '.') 'size in MB'

# Several files: each path is its own run, unquoted paths with blanks are joined as a last resort
$temp = Join-Path ([IO.Path]::GetTempPath()) ('mdb_test_' + [Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($temp)
try {
  $first = Join-Path $temp 'one.mdb'
  $second = Join-Path $temp 'two.mdb'
  $spaced = Join-Path $temp 'three four.mdb'
  foreach ($file in $first, $second, $spaced) { [IO.File]::WriteAllText($file, '') }
  $given = Resolve-GivenPaths @($first, $second)
  Assert-Equal @($first, $second) $given.Found 'two files separately'
  Assert-Equal 0 @($given.Missing).Count 'nothing missing'
  $given = Resolve-GivenPaths @($first, (Join-Path $temp 'missing.mdb'))
  Assert-Equal @($first) $given.Found 'one found'
  Assert-Equal @((Join-Path $temp 'missing.mdb')) $given.Missing 'one missing'
  $parts = @((Join-Path $temp 'three'), 'four.mdb')
  $given = Resolve-GivenPaths $parts
  Assert-Equal @($spaced) $given.Found 'path with blanks without quotes'
  Assert-Equal 0 @($given.Missing).Count 'joined path is not missing'
  $given = Resolve-GivenPaths @($first, $spaced)
  Assert-Equal @($first, $spaced) $given.Found 'path with blanks in quotes'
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
Assert-Equal 'repaired' (Get-RunOutcome $compacted) 'outcome main route'
Assert-Equal 'repaired (fallback route)' (Get-RunOutcome $rebuilt) 'outcome fallback route'
Assert-Equal 'failed' (Get-RunOutcome $failed) 'outcome failure'
Assert-Equal 'cancelled' (Get-RunOutcome $declined) 'outcome declined'
Assert-Equal 'Check: all good' (Get-RunOutcome $checkFine) 'outcome check ok'
Assert-Equal 'Check: warnings' (Get-RunOutcome $checkWarn) 'outcome check warnings'
Assert-Equal 'Check: errors found' (Get-RunOutcome $checkBad) 'outcome check errors'
Assert-Equal 0 (Get-ExitCode @($compacted, $rebuilt, $checkWarn) 0) 'exit 0'
Assert-Equal 1 (Get-ExitCode @($compacted, $failed) 0) 'exit 1 on failure'
Assert-Equal 1 (Get-ExitCode @($declined) 0) 'exit 1 on cancel'
Assert-Equal 1 (Get-ExitCode @($compacted) 1) 'exit 1 on missing file'
Assert-Equal 2 (Get-ExitCode @($compacted, $checkBad) 0) 'exit 2 on check errors'
Assert-Equal 1 (Get-ExitCode @($failed, $checkBad) 0) 'failure beats check errors'

Write-Host ("{0} checks passed, {1} failed" -f $passed, $failures.Count)
foreach ($failure in $failures) { Write-Host "  FAILED $failure" -ForegroundColor Red }
if ($failures.Count -gt 0) { exit 1 }
exit 0
