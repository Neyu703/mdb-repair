//! `mdb-rebuild`: reads a damaged Access database with `mdb_core` and builds a new one through DAO.

pub mod app;
#[cfg(windows)]
pub mod com;
pub mod dao;
pub mod object;
pub mod repair;
