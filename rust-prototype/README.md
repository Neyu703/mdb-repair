# Rust prototype

Measurement only, not used by the app. It needs the `wasm32-unknown-unknown` target and `wasm-bindgen-cli` 0.2.108.

```sh
cargo build --release --target wasm32-unknown-unknown
wasm-bindgen --target nodejs --out-dir pkg target/wasm32-unknown-unknown/release/mdb_core_prototype.wasm
npm init -y && pnpm add jetdb-wasm@0.4.0 mdb-reader@3.2.0 mdb4@npm:mdb-reader@4.0.0
node bench.mjs rust scan path/to/file.mdb
```

## Results (2027-01-01, Node 22 on a 4-core Linux VM, files generated with Jackcess, 5 tables)

Reading every row, time / peak memory of the process:

| File | Rows | mdb-reader 3.2 | jetdb-wasm (rows in JS) | Own wrapper (stays in Wasm) | Native Rust |
|------|------|----------------|-------------------------|------------------------------|-------------|
| 2 MB | 10 k | 0.54 s / 69 MB | 0.07 s / 66 MB | 0.02 s / 52 MB | 0.01 s |
| 52 MB | 250 k | 12.9 s / 186 MB | 1.2 s / 274 MB | 0.31 s / 162 MB | 0.25 s |
| 262 MB | 1.25 M | 65.9 s / 651 MB | 6.6 s / 983 MB | 1.8 s / 619 MB | 1.4 s |
| 836 MB | 4 M | 232 s / 1.8 GB | 20.5 s / 3.1 GB | 5.4 s / 1.9 GB | 4.4 s |

mdb-reader 4.0.0 is no faster. CSV export of 262 MB: 71 s (mdb-reader) against 4.6 s (jetdb).

Rows recovered from a damaged 52 MB file (250 000 rows):

| Damage | mdb-reader with the app's fallback | jetdb |
|--------|------------------------------------|-------|
| cut to 80 % | 200 000 | 200 000 |
| 1 % of pages zeroed | 10 892 | 247 488 |
| 1 % of pages random | 26 570 | 247 482 plausible |
| 5000 random bytes | 12 575 | 99 568 plausible |

Encrypted test files of jackcess-encrypt: mdb-reader opens 3 of 6 (no ACE 2007), jetdb all 6.
1000 randomly damaged 2 MB files through the own wrapper: no Wasm trap, 12 clean errors.

Download: own wrapper 399 kB (211 kB gzip), jetdb-wasm 1.2 MB (486 kB gzip), current worker bundle 321 kB (99 kB gzip).
