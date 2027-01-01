// Drives the installed desktop app through its WebView2 debugging port and takes screenshots of every state.
// Usage: node scripts/smoke-app.mjs <screenshot folder>; DOWNLOADS names the folder the app saves into.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const port = process.env.CDP_PORT ?? "9222";
const out = resolve(process.argv[2] ?? "screenshots");
const downloads = process.env.DOWNLOADS;
const files = join(out, "..", "smoke-files");
mkdirSync(out, { recursive: true });
mkdirSync(files, { recursive: true });

const sample = readFileSync("src/core/__fixtures__/sample.mdb");
writeFileSync(join(files, "sample.mdb"), sample);
writeFileSync(join(files, "not-access.mdb"), "this is a text file, not a database\n".repeat(200));
writeFileSync(join(files, "cut-off.mdb"), sample.subarray(0, 10_000));
writeFileSync(join(files, "protected.accdb"), readFileSync("rust/tests/fixtures/db2013-enc.accdb"));

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function pageTarget() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = targets.find((target) => target.type === "page");
      if (page) return page;
    } catch {
      // The window is not up yet
    }
    await sleep(1000);
  }
  throw new Error("the app offers no page to drive");
}

const socket = new WebSocket((await pageTarget()).webSocketDebuggerUrl);
await new Promise((done, fail) => {
  socket.onopen = done;
  socket.onerror = fail;
});
const waiting = new Map();
const exceptions = [];
let last = 0;
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.text);
  waiting.get(message.id)?.(message);
};
const send = (method, params = {}) =>
  new Promise((done, fail) => {
    last += 1;
    waiting.set(last, ({ result, error }) => (error ? fail(new Error(`${method}: ${error.message}`)) : done(result)));
    socket.send(JSON.stringify({ id: last, method, params }));
  });
const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true })).result.value;

async function waitFor(expression, what) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (await evaluate(expression)) return;
    await sleep(500);
  }
  throw new Error(`never appeared: ${what}`);
}

const button = (label) =>
  `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(label)})`;
const click = async (label) => {
  await waitFor(`Boolean(${button(label)})`, label);
  // A real mouse click: WebView2 only lets a user's click start a second download
  const [x, y] = await evaluate(`(() => {
    const target = ${button(label)};
    target.scrollIntoView({ block: "center" });
    const box = target.getBoundingClientRect();
    return [box.x + box.width / 2, box.y + box.height / 2];
  })()`);
  for (const type of ["mousePressed", "mouseReleased"]) {
    await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  }
};
const text = (part) => `document.body.innerText.includes(${JSON.stringify(part)})`;

async function shot(name) {
  await sleep(500);
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(out, `${name}.png`), Buffer.from(data, "base64"));
  const overflow = await evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth");
  console.log(`${name}: ${overflow > 0 ? `page is ${overflow}px too wide` : "fits"}`);
  if (overflow > 0) failures.push(`${name} is ${overflow}px too wide`);
}

async function choose(file) {
  const { root } = await send("DOM.getDocument");
  const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector: 'input[type="file"]' });
  await send("DOM.setFileInputFiles", { nodeId, files: [join(files, file)] });
  await waitFor(`${text(file)} && !document.querySelector('[aria-busy="true"]')`, file);
  await sleep(1500);
  await evaluate(`document.querySelector('input[type="file"]').closest("section").querySelector("strong").scrollIntoView()`);
}

const failures = [];
async function step(name, run) {
  try {
    await run();
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
    await shot(`failed-${name}`);
  }
}

await send("Runtime.enable");
await send("DOM.enable");
await waitFor(`Boolean(document.querySelector('input[type="file"]'))`, "the page");
await click("DE");
await sleep(6000); // the update check has given up by now

await step("start", async () => {
  if (await evaluate(text("ist verfügbar"))) throw new Error("an update is offered although there is no feed");
  await shot("01-start");
});
await step("check", async () => {
  await choose("sample.mdb");
  await shot("02-checked");
});
await step("save", async () => {
  await click("Bericht als Text");
  await click("Alle Tabellen herunterladen (ZIP)");
  await sleep(4000);
  console.log(await evaluate(`[...document.querySelectorAll('[role="status"], [role="alert"]')].map((e) => e.innerText).join(" | ")`));
  if (!downloads) return;
  const saved = readdirSync(downloads);
  console.log(`saved: ${saved.join(", ")}`);
  for (const end of [".txt", ".zip"]) if (!saved.some((name) => name.endsWith(end))) throw new Error(`no ${end} file was saved`);
  await shot("03-saved");
});
await step("not-access", async () => {
  await choose("not-access.mdb");
  await shot("04-not-a-database");
});
await step("cut-off", async () => {
  await choose("cut-off.mdb");
  await shot("05-cut-off");
});
await step("password", async () => {
  await choose("protected.accdb");
  await shot("06-password-needed");
  const type = async (value) => {
    await evaluate(`document.querySelector('input[type="password"]').focus()`);
    await evaluate(`document.querySelector('input[type="password"]').select()`);
    await send("Input.insertText", { text: value });
    await click("Mit Kennwort prüfen");
    await sleep(2500);
  };
  await type("wrong");
  await shot("07-password-wrong");
  await type("1234");
  await waitFor(`!document.querySelector('input[type="password"]')`, "the report of the protected file");
  await shot("08-password-right");
});
await step("links", async () => {
  const before = await evaluate("location.href");
  await evaluate(`document.querySelector('a[href*="mdb-rebuild-64"]').click()`);
  await evaluate(`[...document.querySelectorAll("footer a")].at(-1).click()`);
  await sleep(3000);
  const after = await evaluate("location.href");
  if (after !== before) throw new Error(`the window left the page for ${after}`);
});
await step("small", async () => {
  await send("Emulation.setDeviceMetricsOverride", { width: 360, height: 640, deviceScaleFactor: 1, mobile: false });
  await choose("sample.mdb");
  await shot("09-small-report");
  await evaluate(`document.getElementById("repair").scrollIntoView()`);
  await shot("10-small-repair");
});

if (exceptions.length) failures.push(`exceptions in the page: ${exceptions.join("; ")}`);
socket.close();
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("the app passed");
