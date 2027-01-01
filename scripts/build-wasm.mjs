// Builds the Rust core (rust/) into src/wasm/pkg. Needs the wasm32-unknown-unknown target and
// wasm-bindgen-cli in the version Cargo.toml pins.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const run = (command, args) => execFileSync(command, args, { cwd: root, stdio: "inherit" });

run("cargo", ["build", "--release", "--target", "wasm32-unknown-unknown", "--manifest-path", "rust/Cargo.toml"]);
run("wasm-bindgen", [
  "--target",
  "web",
  "--out-dir",
  "src/wasm/pkg",
  "rust/target/wasm32-unknown-unknown/release/mdb_core.wasm",
]);
