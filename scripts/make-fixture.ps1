# Builds the small synthetic test database src/core/__fixtures__/sample.mdb (no real data).
# Needs the Access driver (ACE) on Windows. Run: powershell -NoProfile -File scripts\make-fixture.ps1
$ErrorActionPreference = 'Stop'
$target = Join-Path $PSScriptRoot '..\src\core\__fixtures__\sample.mdb'
New-Item -ItemType Directory -Force (Split-Path $target) | Out-Null
if (Test-Path $target) { Remove-Item $target }

$provider = 'Microsoft.ACE.OLEDB.16.0'
$catalog = New-Object -ComObject ADOX.Catalog
$catalog.Create("Provider=$provider;Data Source=$target;Jet OLEDB:Engine Type=5") | Out-Null
$catalog.ActiveConnection.Close()

$connection = New-Object -ComObject ADODB.Connection
$connection.Open("Provider=$provider;Data Source=$target")
$statements = @(
  'CREATE TABLE STOERUNG (ID LONG, MELDUNG TEXT(50), DATUM DATETIME)',
  'CREATE TABLE VERSION (NAME TEXT(20), NUMMER DOUBLE)',
  'CREATE TABLE ANLAGE (ANLAGE_ID LONG CONSTRAINT pk_anlage PRIMARY KEY, BEZEICHNUNG TEXT(50))',
  "INSERT INTO STOERUNG VALUES (1, 'Pumpe steht', #2026-11-01#)",
  "INSERT INTO STOERUNG VALUES (2, 'Sensor defekt', #2026-11-02#)",
  "INSERT INTO STOERUNG VALUES (3, 'Druck zu hoch', #2026-11-03#)",
  "INSERT INTO VERSION VALUES ('Schema', 2)",
  "INSERT INTO ANLAGE VALUES (1, 'Halle 1')",
  'ALTER TABLE STOERUNG ADD COLUMN ANLAGE_ID LONG',
  'ALTER TABLE STOERUNG ADD CONSTRAINT fk_stoerung_anlage FOREIGN KEY (ANLAGE_ID) REFERENCES ANLAGE (ANLAGE_ID)',
  'CREATE VIEW OffeneStoerungen AS SELECT ID, MELDUNG FROM STOERUNG',
  'CREATE PROCEDURE StoerungenSeit (Ab DATETIME) AS SELECT * FROM STOERUNG WHERE DATUM >= Ab'
)
foreach ($statement in $statements) { $connection.Execute($statement) | Out-Null }
$connection.Close()
Write-Output "angelegt: $target ($((Get-Item $target).Length) Bytes)"
