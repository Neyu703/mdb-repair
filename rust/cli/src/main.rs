//! The command line around `mdb_rebuild`.

use std::process::ExitCode;

use mdb_rebuild::app;

fn main() -> ExitCode {
    let options = match app::options(std::env::args().skip(1)) {
        Ok(Some(options)) => options,
        Ok(None) => {
            println!("{}", app::USAGE);
            return ExitCode::SUCCESS;
        }
        Err(error) => {
            eprintln!("{error}\n\n{}", app::USAGE);
            return ExitCode::FAILURE;
        }
    };
    let pause = options.pause;
    let code = match run(options) {
        Ok(code) => code,
        Err(error) => {
            eprintln!("\nFailed: {error}\nThe original is unchanged.");
            1
        }
    };
    if pause {
        // Keeps the window open when the program was started by double-click or drag and drop
        println!("\nPress Enter to close.");
        let _ = read_line();
    }
    ExitCode::from(code)
}

fn read_line() -> String {
    let mut line = String::new();
    let _ = std::io::stdin().read_line(&mut line);
    line.trim().to_owned()
}

#[cfg(not(windows))]
fn run(_: app::Options) -> Result<u8, String> {
    let _ = read_line;
    Err("mdb-rebuild needs Windows with the Access database engine".into())
}

#[cfg(windows)]
fn run(mut options: app::Options) -> Result<u8, String> {
    if options.sources.is_empty() {
        let folder = std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(std::path::Path::to_path_buf));
        let found = folder.map_or_else(Vec::new, |folder| app::databases(&folder));
        if !options.pause {
            return Err("no database given".into());
        }
        println!("Which database should be repaired?\n");
        for (index, path) in found.iter().enumerate() {
            println!("  [{}] {}", index + 1, path.display());
        }
        println!("\nNumber, a = all, or drag a file in here. Put \"c \" before it to only check. Enter cancels.");
        let Some((sources, check)) = app::choose(&read_line(), &found) else {
            return Ok(0);
        };
        options.sources = sources;
        options.settings.check |= check;
    }
    let sources = app::expand(&options.sources);
    if sources.is_empty() {
        return Err("no database found".into());
    }
    let mut codes = Vec::new();
    for source in &sources {
        println!("\n=== {} ===", source.display());
        codes.push(match one(&options, source) {
            Ok(code) => code,
            Err(error) => {
                eprintln!("\nFailed: {error}\nThe original is unchanged.");
                1
            }
        });
    }
    Ok(app::worst(&codes))
}

#[cfg(windows)]
fn one(options: &app::Options, source: &std::path::Path) -> Result<u8, String> {
    use std::fs;
    use std::os::windows::fs::OpenOptionsExt;

    use mdb_core::database::{Database, ErrorKind};
    use mdb_rebuild::com;
    use mdb_rebuild::repair::{repair, Job};

    let bytes = fs::read(source).map_err(|error| format!("cannot read the file: {error}"))?;
    let mut warnings = app::precheck(&bytes, bytes.len() as u64)?;
    if app::lock_file(source).is_some() {
        // Sharing nothing fails while another program has the file open
        let alone = fs::OpenOptions::new().read(true).share_mode(0).open(source).is_ok();
        warnings.push(if alone {
            "a lock file exists but nothing has the database open: probably left over after a crash".into()
        } else {
            "the database is open right now: the copy is a snapshot, later entries are missing".into()
        });
    }

    let mut password = options.password.clone();
    let ace = loop {
        match Database::open(bytes.clone(), password.as_deref()) {
            Ok(database) => break database.ace,
            Err(error) if error.kind == ErrorKind::Password && options.pause => {
                println!("The database has a password. Enter it (empty cancels):");
                let typed = com::hidden_line();
                if typed.is_empty() {
                    return Err("no password given".into());
                }
                password = Some(typed);
            }
            Err(error) => return Err(format!("cannot read the file: {}", error.message)),
        }
    };
    // DAO.DBEngine.36 comes with 32-bit Windows and only handles .mdb
    let engines: &[&str] = if ace {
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

    let target = app::target_path(options, source, ace);
    let full = std::path::absolute(&target).map_err(|error| error.to_string())?;
    let folder = full.parent().ok_or("the target has no folder")?;
    fs::create_dir_all(folder).map_err(|error| format!("cannot create the folder: {error}"))?;
    let work = std::env::temp_dir().join(format!("mdb-rebuild-{}", std::process::id()));
    fs::create_dir_all(&work).map_err(|error| format!("cannot create a work folder: {error}"))?;
    let space = |path: &std::path::Path| path.to_str().and_then(com::free_space);
    app::enough_space(bytes.len() as u64, space(&work), space(folder))?;

    let mut lines = vec![format!("Source: {}", source.display())];
    let mut log = |line: String| {
        println!("{line}");
        lines.push(line);
    };
    warnings.into_iter().for_each(|warning| log(format!("! {warning}")));
    let mut confirm = |question: &str| {
        options.pause && {
            println!("{question} (y = yes)");
            read_line().eq_ignore_ascii_case("y")
        }
    };
    let job = Job {
        source: bytes,
        password: password.as_deref(),
        work: &work,
        target: &full,
        settings: options.settings,
    };
    let outcome = repair(&engine, &job, &mut confirm, &mut log);
    let _ = fs::remove_dir_all(&work);
    if let Err(error) = &outcome {
        log(format!("! {error}"));
    }
    let path = full.with_extension("log");
    fs::write(&path, lines.join("\r\n")).map_err(|error| format!("cannot write the log: {error}"))?;
    println!("\nLog: {}", path.display());
    outcome
}
