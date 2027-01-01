//! Reads, checks and exports Access databases; the page runs it as WebAssembly in a worker.

pub mod checks;
pub mod database;
pub mod diagnosis;
pub mod errors;
pub mod export;
pub mod header;
pub mod message;
pub mod rebuild;
#[cfg(test)]
mod tests;
pub mod text;
pub mod verify;
#[cfg(target_arch = "wasm32")]
mod wasm;
