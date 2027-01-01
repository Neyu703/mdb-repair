// Usage: node bench.mjs <engine> <task> <file>   engine: mdb3 | mdb4 | jetdb | rust ; task: scan | csv
// Prints one JSON line. Install the engines first: see README.md.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const [engine, task, file] = process.argv.slice(2);
const require = createRequire(`${process.cwd()}/package.json`);
const bytes = readFileSync(file);
const totals = { tables: 0, rows: 0, headerRows: 0, skipped: 0, unreadableTables: 0, outputChars: 0 };

const cell = (value) => (value === null ? "" : value instanceof Date ? value.toISOString() : String(value));
const csvLine = (values) => values.map((value) => (/[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value)).join(",");

async function load() {
  if (engine === "jetdb") return (await import(require.resolve("jetdb-wasm"))).Database;
  if (engine === "rust") return require(`${process.cwd()}/pkg/mdb_core_prototype.js`).scan;
  return require(engine === "mdb3" ? "mdb-reader" : "mdb4").default;
}

const lib = await load();
const start = performance.now();
try {
  if (engine === "rust") {
    Object.assign(totals, JSON.parse(lib(bytes)));
  } else {
    const db = engine === "jetdb" ? lib.open(bytes) : new lib(bytes);
    for (const name of engine === "jetdb" ? db.tables() : db.getTableNames()) {
      totals.tables++;
      try {
        if (engine === "jetdb") {
          if (task === "csv") totals.outputChars += db.csv(name).length;
          else {
            const { rows, skipped } = db.rows(name);
            totals.rows += rows.length;
            totals.skipped += skipped;
          }
        } else {
          const table = db.getTable(name);
          totals.headerRows += table.rowCount;
          const rows = table.getData();
          totals.rows += rows.length;
          if (task === "csv") {
            const columns = table.getColumnNames();
            totals.outputChars += [csvLine(columns), ...rows.map((row) => csvLine(columns.map((c) => cell(row[c]))))].join("\r\n").length;
          }
        }
      } catch {
        totals.unreadableTables++;
      }
    }
  }
} catch (error) {
  totals.error = String(error?.message ?? error).slice(0, 120);
}
const ms = Math.round(performance.now() - start);
const peakMb = Math.round(process.resourceUsage().maxRSS / 1024);
console.log(JSON.stringify({ engine, task, ms, peakMb, ...totals }));
