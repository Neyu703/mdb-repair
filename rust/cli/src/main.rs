//! The command line around `mdb_rebuild`.

use std::process::ExitCode;

use mdb_rebuild::app;

fn main() -> ExitCode {
    let options = match app::options(std::env::args().skip(1)) {
        Ok(Some(options)) => options,
        Ok(None) => {
            println!("{}", app::USAGE);
            pause(std::env::args().len() == 1);
            return ExitCode::SUCCESS;
        }
        Err(error) => {
            eprintln!("{error}\n\n{}", app::USAGE);
            return ExitCode::FAILURE;
        }
    };
    let code = match run(&options) {
        Ok(code) => code,
        Err(error) => {
            eprintln!("\nFailed: {error}\nThe original is unchanged.");
            1
        }
    };
    pause(options.pause);
    ExitCode::from(code)
}

/// Keeps the window open when the program was started by double-click or drag and drop.
fn pause(wanted: bool) {
    if wanted {
        println!("\nPress Enter to close.");
        let _ = std::io::stdin().read_line(&mut String::new());
    }
}

#[cfg(not(windows))]
fn run(_: &app::Options) -> Result<u8, String> {
    Err("mdb-rebuild needs Windows with the Access database engine".into())
}

#[cfg(windows)]
fn run(options: &app::Options) -> Result<u8, String> {
    use std::fs;

    use mdb_core::database::Database;
    use mdb_core::rebuild::rebuild;
    use mdb_rebuild::{com, dao::Dao};

    let bytes = fs::read(&options.source).map_err(|error| format!("cannot read the file: {error}"))?;
    let password = options.password.as_deref();
    let mut database =
        Database::open(bytes, password).map_err(|error| format!("cannot read the file: {}", error.message))?;
    // DAO.DBEngine.36 comes with 32-bit Windows and only writes .mdb
    let engines: &[&str] = if database.ace {
        &["DAO.DBEngine.120"]
    } else {
        &["DAO.DBEngine.120", "DAO.DBEngine.36"]
    };
    let engine = engines.iter().find_map(|name| com::create(name).ok()).ok_or_else(|| {
        format!(
            "no Access database engine for this {}-bit program. Try the {}-bit mdb-rebuild, or install the \
             Microsoft Access Database Engine.",
            usize::BITS,
            if usize::BITS == 64 { 32 } else { 64 },
        )
    })?;

    let target = app::target_path(options, database.ace);
    let full = std::path::absolute(&target).map_err(|error| error.to_string())?;
    if let Some(folder) = full.parent() {
        fs::create_dir_all(folder).map_err(|error| format!("cannot create the folder: {error}"))?;
    }
    let path = full.to_str().ok_or("the target path is not valid Unicode")?;
    println!("Reading {}\nWriting {path}\n", options.source.display());
    let mut dao = Dao::create(&engine, path, database.ace)?;
    let report = rebuild(&mut database, &mut dao, |done, total, name| {
        println!("[{}/{total}] {name}", done + 1);
    });
    let closed = dao.close(password);

    let mut lines = vec![
        format!("Source: {}", options.source.display()),
        format!("Result: {path}"),
    ];
    lines.extend(app::summary(&report));
    if let Err(error) = &closed {
        lines.push(format!("! {error}"));
    }
    println!("\n{}", lines[2..].join("\n"));
    let log = full.with_extension("log");
    fs::write(&log, lines.join("\r\n")).map_err(|error| format!("cannot write the log: {error}"))?;
    println!("\nLog: {}", log.display());
    Ok(if closed.is_err() { 2 } else { app::exit_code(&report) })
}
