//! Reads the database definition page (page 0) straight from the bytes, so even files the reader refuses
//! get their facts. Offsets follow mdb-reader's JetFormat tables and mdbtools' HACKING.

use serde_json::{json, Value};

use crate::message::{Finding, Severity};

const SIGNATURE_OFFSET: usize = 4;
const SIGNATURE_LENGTH: usize = 15;
const VERSION_OFFSET: usize = 0x14;
const SCRAMBLE_START: usize = 0x18;
const SCRAMBLE_KEY: [u8; 4] = [0xc7, 0xda, 0x39, 0x6b];
const ENCODING_KEY_OFFSET: usize = 0x3e;
const PASSWORD_OFFSET: usize = 0x42;
const CREATION_DATE_OFFSET: usize = 0x72;
const DAYS_TO_UNIX_EPOCH: f64 = 25569.0;
const GIB: f64 = (1u64 << 30) as f64;
/// Access refuses to grow a database beyond 2 GB; warn while there is still room to compact.
const SIZE_LIMIT: f64 = 2.0 * GIB;
const SIZE_WARNING: f64 = 1.8 * GIB;

const FORMATS: [&str; 7] = [
    "Jet 3 (Access 97)",
    "Jet 4 (Access 2000–2003)",
    "ACE 12 (Access 2007)",
    "ACE 14 (Access 2010)",
    "ACE 15 (Access 2013)",
    "ACE 16 (Access 2016)",
    "ACE 17 (Access 2019)",
];

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Engine {
    Jet,
    Ace,
}

pub struct Protection {
    /// Days since 30.12.1899; None for Jet 3.
    creation_days: Option<f64>,
    /// The database password, if one is set.
    password: Option<String>,
    encoded: bool,
}

pub enum Header {
    Empty,
    Foreign,
    Access {
        engine: Engine,
        version: u8,
        format: Option<&'static str>,
        page_size: Option<usize>,
        protection: Option<Protection>,
    },
}

/// Plain RC4; symmetric, so it also scrambles.
pub fn rc4(key: &[u8], data: &mut [u8]) {
    let mut state: [u8; 256] = std::array::from_fn(|index| index as u8);
    let mut j = 0usize;
    for i in 0..256 {
        j = (j + usize::from(state[i]) + usize::from(key[i % key.len()])) % 256;
        state.swap(i, j);
    }
    let (mut i, mut j) = (0usize, 0usize);
    for byte in data {
        i = (i + 1) % 256;
        j = (j + usize::from(state[i])) % 256;
        state.swap(i, j);
        *byte ^= state[(usize::from(state[i]) + usize::from(state[j])) % 256];
    }
}

fn read_protection(bytes: &[u8], version: u8) -> Protection {
    // Jet 3 scrambles 126 bytes and keeps a 20-byte password, later versions 128 and 40.
    let jet3 = version == 0;
    let (scrambled, password_size) = if jet3 { (126, 20) } else { (128, 40) };
    let mut page = bytes[..SCRAMBLE_START + scrambled].to_vec();
    rc4(&SCRAMBLE_KEY, &mut page[SCRAMBLE_START..]);
    let mut days = [0u8; 8];
    days.copy_from_slice(&page[CREATION_DATE_OFFSET..CREATION_DATE_OFFSET + 8]);
    let days = f64::from_le_bytes(days);
    // Jet 4 and later XOR the password with the integer part of the creation date, repeated.
    let mask = if jet3 {
        [0; 4]
    } else {
        (days.floor() as i32).to_le_bytes()
    };
    let password: Vec<u8> = page[PASSWORD_OFFSET..PASSWORD_OFFSET + password_size]
        .iter()
        .enumerate()
        .map(|(index, byte)| byte ^ mask[index % 4])
        .collect();
    // One byte per character in Jet 3, UTF-16 later
    let units: Vec<u16> = if jet3 {
        password.iter().map(|byte| u16::from(*byte)).collect()
    } else {
        password
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect()
    };
    let end = units.iter().position(|unit| *unit == 0).unwrap_or(units.len());
    Protection {
        creation_days: (!jet3).then_some(days),
        password: (end > 0).then(|| String::from_utf16_lossy(&units[..end])),
        encoded: page[ENCODING_KEY_OFFSET..ENCODING_KEY_OFFSET + 4]
            .iter()
            .any(|byte| *byte != 0),
    }
}

pub fn read(bytes: &[u8]) -> Header {
    if bytes.is_empty() {
        return Header::Empty;
    }
    let signature = bytes.get(SIGNATURE_OFFSET..SIGNATURE_OFFSET + SIGNATURE_LENGTH);
    let engine = match signature {
        _ if bytes.len() <= VERSION_OFFSET || bytes[0] != 0 => return Header::Foreign,
        Some(b"Standard Jet DB") => Engine::Jet,
        Some(b"Standard ACE DB") => Engine::Ace,
        _ => return Header::Foreign,
    };
    let version = bytes[VERSION_OFFSET];
    let format = FORMATS.get(usize::from(version)).copied();
    let page_size = format.map(|_| if version == 0 { 2048 } else { 4096 });
    let complete = page_size.is_some_and(|size| bytes.len() >= size);
    let protection = complete.then(|| read_protection(bytes, version));
    Header::Access {
        engine,
        version,
        format,
        page_size,
        protection,
    }
}

fn header(severity: Severity, key: &str) -> Finding {
    Finding::new("header", severity, key)
}

fn size_findings(size: usize, page_size: usize) -> Vec<Finding> {
    if size < page_size {
        return vec![header(Severity::Error, "header.smallerThanPage").values(json!({ "pageSize": page_size }))];
    }
    let rest = size % page_size;
    if rest == 0 {
        return Vec::new();
    }
    vec![header(Severity::Error, "header.truncated").values(json!({ "pageSize": page_size, "rest": rest }))]
}

fn limit_findings(size: usize) -> Vec<Finding> {
    let size = size as f64;
    let values = json!({ "gigabytes": size / GIB });
    if size > SIZE_LIMIT {
        vec![header(Severity::Error, "header.overLimit").values(values)]
    } else if size >= SIZE_WARNING {
        vec![header(Severity::Warning, "header.nearLimit").values(values)]
    } else {
        Vec::new()
    }
}

fn protection_findings(engine: Engine, protection: &Protection) -> Vec<Finding> {
    if engine == Engine::Ace && protection.encoded {
        return vec![header(Severity::Warning, "header.encrypted")];
    }
    let password = protection
        .password
        .is_some()
        .then(|| header(Severity::Warning, "header.passwordSet"));
    let coded = protection.encoded.then(|| header(Severity::Info, "header.encoded"));
    password.into_iter().chain(coded).collect()
}

/// `size` is the length of the file, `start` at least its first page.
pub fn findings(start: &[u8], size: usize) -> Vec<Finding> {
    match read(start) {
        Header::Empty => vec![header(Severity::Error, "header.empty")],
        Header::Foreign => vec![header(Severity::Error, "header.foreign")],
        Header::Access {
            version,
            page_size: None,
            ..
        } => {
            let unknown = header(Severity::Warning, "header.unknownVersion")
                .values(json!({ "version": version, "known": FORMATS.join(", ") }));
            std::iter::once(unknown).chain(limit_findings(size)).collect()
        }
        Header::Access {
            engine,
            page_size: Some(page_size),
            protection,
            ..
        } => {
            let mut all = size_findings(size, page_size);
            all.extend(limit_findings(size));
            if let Some(protection) = protection {
                all.extend(protection_findings(engine, &protection));
            }
            all
        }
    }
}

/// Only an encrypted ACE file needs the password to be read; Jet passwords are no encryption.
pub fn is_encrypted(start: &[u8]) -> bool {
    matches!(read(start), Header::Access { engine: Engine::Ace, protection: Some(protection), .. } if protection.encoded)
}

/// Year, month and day of a day count since 1970-01-01.
pub fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    (
        yoe + era * 400 + i64::from(month <= 2),
        month,
        doy - (153 * mp + 2) / 5 + 1,
    )
}

/// An Access date (days since 30.12.1899) as milliseconds since the Unix epoch; None when it is no date.
pub fn unix_millis(days: f64) -> Option<i64> {
    let millis = ((days - DAYS_TO_UNIX_EPOCH) * 86_400_000.0).round();
    (millis.abs() <= 8.64e15).then_some(millis as i64)
}

fn iso(millis: i64) -> String {
    let (year, month, day) = civil_from_days(millis.div_euclid(86_400_000));
    let time = millis.rem_euclid(86_400_000);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        time / 3_600_000,
        time / 60_000 % 60,
        time / 1000 % 60,
        time % 1000
    )
}

pub fn file_facts(start: &[u8], size: usize) -> Value {
    let Header::Access {
        engine,
        format,
        page_size,
        protection,
        ..
    } = read(start)
    else {
        return json!({ "format": null, "pageSize": null, "size": size, "creationDate": null, "hasPassword": false });
    };
    let creation = protection
        .as_ref()
        .and_then(|p| p.creation_days)
        .and_then(unix_millis)
        .map(iso);
    // ACE has no separate password: setting one always encrypts the file
    let has_password = protection.is_some_and(|p| p.password.is_some() || (engine == Engine::Ace && p.encoded));
    json!({ "format": format, "pageSize": page_size, "size": size, "creationDate": creation, "hasPassword": has_password })
}

/// The database password of a file that is not encrypted. It only locks Access' door: the rows can be read
/// without it, so whoever writes a copy has to ask for it. Encrypted files are the reader's business.
pub fn database_password(start: &[u8]) -> Option<String> {
    if is_encrypted(start) {
        return None;
    }
    match read(start) {
        Header::Access { protection, .. } => protection?.password,
        _ => None,
    }
}
