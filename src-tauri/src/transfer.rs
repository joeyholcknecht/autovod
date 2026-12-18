//! Consent-based recording transfer storage.
//!
//! The web view negotiates transfers with peers. This module only reads files the
//! user explicitly selected and writes into folders the user explicitly selected.
//! Peers never see local paths. Every chunk carries a SHA-256 digest that is checked
//! before it is written, and the finished file is verified against the announced
//! SHA-256 before it receives its final, non-overwriting name.
use crate::{db, err, file_identity, parse_review_path, Res};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::SystemTime,
};
use tauri::{ipc::Response, AppHandle, Emitter, Manager, State};

pub const CHUNK: u64 = 64 * 1024;
pub const HEADER: usize = 56;
const MAGIC: &[u8; 4] = b"AVF1";
const MAX_SIZE: u64 = 64 * 1024 * 1024 * 1024;
const SPACE_MARGIN: u64 = 256 * 1024 * 1024;
const VIDEO: [&str; 5] = ["mp4", "mov", "webm", "mkv", "m4v"];

struct Source {
    path: PathBuf,
    size: u64,
    modified: SystemTime,
    file: File,
}
struct Sink {
    file: File,
    part: PathBuf,
    dir: PathBuf,
    name: String,
    size: u64,
    sha: String,
    next: u32,
    chunks: u32,
}
#[derive(Default)]
pub struct Transfers {
    sources: Mutex<HashMap<String, Source>>,
    sinks: Mutex<HashMap<String, Sink>>,
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn valid_sha(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}
fn valid_id(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}
pub fn chunk_count(size: u64) -> u32 {
    size.div_ceil(CHUNK) as u32
}

/// Reduce a peer-supplied filename to a safe basename for any supported OS.
pub fn sanitize_name(raw: &str) -> Option<String> {
    let base = raw.rsplit(['/', '\\']).next()?;
    let cleaned: String = base
        .chars()
        .filter(|c| !c.is_control() && !"<>:\"/\\|?*".contains(*c))
        .collect();
    let cleaned = cleaned.trim().trim_end_matches(['.', ' ']);
    let (stem, ext) = cleaned.rsplit_once('.')?;
    let ext = ext.to_ascii_lowercase();
    if !VIDEO.contains(&ext.as_str()) {
        return None;
    }
    let stem: String = stem
        .trim()
        .trim_end_matches(['.', ' '])
        .chars()
        .take(100)
        .collect();
    let stem = stem.trim_end_matches(['.', ' ']);
    let upper = stem
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    let reserved = matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((upper.starts_with("COM") || upper.starts_with("LPT"))
            && upper.len() == 4
            && upper.as_bytes()[3].is_ascii_digit());
    if stem.is_empty() || stem.starts_with('.') || reserved {
        return None;
    }
    Some(format!("{stem}.{ext}"))
}

/// Pick a destination that does not exist yet: "name.mp4", "name (2).mp4", ...
pub fn candidate(name: &str, n: u32) -> String {
    if n < 2 {
        return name.to_string();
    }
    match name.rsplit_once('.') {
        Some((stem, ext)) => format!("{stem} ({n}).{ext}"),
        None => format!("{name} ({n})"),
    }
}

pub fn part_path(dir: &Path, sha: &str) -> PathBuf {
    dir.join(format!(".{}.autovod-part", &sha[..16]))
}

pub fn encode_frame(id: &str, index: u32, payload: &[u8]) -> Res<Vec<u8>> {
    if !valid_id(id) || payload.len() as u64 > CHUNK {
        return Err("Invalid transfer".into());
    }
    let mut out = Vec::with_capacity(HEADER + payload.len());
    out.extend_from_slice(MAGIC);
    for i in 0..16 {
        out.push(u8::from_str_radix(&id[i * 2..i * 2 + 2], 16).map_err(err)?);
    }
    out.extend_from_slice(&index.to_le_bytes());
    out.extend_from_slice(&Sha256::digest(payload));
    out.extend_from_slice(payload);
    Ok(out)
}
pub struct Frame<'a> {
    pub id: String,
    pub index: u32,
    pub digest: &'a [u8],
    pub payload: &'a [u8],
}
pub fn decode_frame(raw: &[u8]) -> Res<Frame<'_>> {
    if raw.len() < HEADER || &raw[..4] != MAGIC || (raw.len() - HEADER) as u64 > CHUNK {
        return Err("Invalid transfer frame".into());
    }
    Ok(Frame {
        id: hex(&raw[4..20]),
        index: u32::from_le_bytes(raw[20..24].try_into().map_err(err)?),
        digest: &raw[24..56],
        payload: &raw[HEADER..],
    })
}

pub fn sha256_file(path: &Path, progress: impl Fn(f64)) -> Res<String> {
    let mut file = File::open(path).map_err(err)?;
    let size = file.metadata().map_err(err)?.len().max(1);
    let mut hasher = Sha256::new();
    let mut buf = vec![0; 1 << 20];
    let (mut done, mut step) = (0u64, 0u64);
    loop {
        let n = file.read(&mut buf).map_err(err)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        done += n as u64;
        if done / (64 << 20) != step {
            step = done / (64 << 20);
            progress(done as f64 / size as f64);
        }
    }
    Ok(hex(&hasher.finalize()))
}

#[cfg(windows)]
pub fn free_space(dir: &Path) -> Res<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let wide: Vec<u16> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut free = 0u64;
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    if ok == 0 {
        return Err("Free space unavailable for this folder".into());
    }
    Ok(free)
}
#[cfg(unix)]
pub fn free_space(dir: &Path) -> Res<u64> {
    use std::os::unix::ffi::OsStrExt;
    let c = std::ffi::CString::new(dir.as_os_str().as_bytes()).map_err(err)?;
    let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(c.as_ptr(), &mut s) } != 0 {
        return Err("Free space unavailable for this folder".into());
    }
    Ok(s.f_bavail as u64 * s.f_frsize as u64)
}

fn known_hash(app: &AppHandle, path: &Path) -> Option<String> {
    let id = file_identity(path).ok()?;
    db(app)
        .ok()?
        .query_row("SELECT sha256 FROM media_hash WHERE id=?", [&id], |r| {
            r.get::<_, String>(0)
        })
        .ok()
}
fn remember(app: &AppHandle, path: &Path, size: u64, sha: &str) {
    if let (Ok(id), Ok(db)) = (file_identity(path), db(app)) {
        let _ = db.execute(
            "INSERT OR REPLACE INTO media_hash(id,size,sha256) VALUES (?,?,?)",
            rusqlite::params![id, size as i64, sha],
        );
    }
}
fn hash_cached(app: &AppHandle, path: &Path, emit: Option<&str>) -> Res<String> {
    if let Some(sha) = known_hash(app, path) {
        return Ok(sha);
    }
    let size = path.metadata().map_err(err)?.len();
    let sha = sha256_file(path, |f| {
        if let Some(label) = emit {
            let _ = app.emit("transfer-hash", (label, f));
        }
    })?;
    remember(app, path, size, &sha);
    Ok(sha)
}

/// Find an existing local copy with the same content. Only previously hashed files
/// and same-size videos in the chosen folder are considered.
fn existing_copy(app: &AppHandle, dir: &Path, size: u64, sha: &str) -> Option<PathBuf> {
    if let Ok(conn) = db(app) {
        if let Ok(mut stmt) = conn.prepare("SELECT id FROM media_hash WHERE sha256=? AND size=?") {
            let ids: Vec<String> = stmt
                .query_map(rusqlite::params![sha, size as i64], |r| r.get(0))
                .map(|rows| rows.flatten().collect())
                .unwrap_or_default();
            for id in ids {
                if let Some(p) = parse_review_path(&id) {
                    let p = PathBuf::from(p);
                    if file_identity(&p).is_ok_and(|now| now == id) {
                        return Some(p);
                    }
                }
            }
        }
    }
    let entries = std::fs::read_dir(dir).ok()?;
    let mut checked = 0;
    for entry in entries.flatten() {
        let p = entry.path();
        let same = entry
            .metadata()
            .is_ok_and(|m| m.is_file() && m.len() == size);
        if !same || file_identity(&p).is_err() {
            continue;
        }
        checked += 1;
        if checked > 8 {
            break;
        }
        if hash_cached(app, &p, None).is_ok_and(|h| h == sha) {
            return Some(p);
        }
    }
    None
}

fn allowed_dir(app: &AppHandle, dir: &Path) -> Res<()> {
    if !dir.is_dir() || !app.asset_protocol_scope().is_allowed(dir.join("x.mp4")) {
        return Err("Choose a destination folder".into());
    }
    Ok(())
}

#[derive(serde::Serialize)]
pub struct Prepared {
    token: String,
    name: String,
    size: u64,
    sha256: String,
}
#[tauri::command]
pub async fn transfer_prepare(
    app: AppHandle,
    state: State<'_, Transfers>,
    path: PathBuf,
) -> Res<Prepared> {
    if !app.asset_protocol_scope().is_allowed(&path) {
        return Err("Choose a recording to send".into());
    }
    file_identity(&path)?;
    let meta = path.metadata().map_err(err)?;
    if meta.len() == 0 || meta.len() > MAX_SIZE {
        return Err("Recordings must be between 1 byte and 64 GiB".into());
    }
    let raw = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    let name = sanitize_name(raw).ok_or("Unsupported recording name")?;
    let (a, p) = (app.clone(), path.clone());
    let label = name.clone();
    let sha = tauri::async_runtime::spawn_blocking(move || hash_cached(&a, &p, Some(&label)))
        .await
        .map_err(err)??;
    let after = path.metadata().map_err(err)?;
    if after.len() != meta.len() || after.modified().ok() != meta.modified().ok() {
        return Err("The recording changed while it was being checked".into());
    }
    let token = format!(
        "s{}",
        &sha256_hex(format!("{}{:?}{}", sha, SystemTime::now(), path.display()).as_bytes())[..24]
    );
    state.sources.lock().map_err(err)?.insert(
        token.clone(),
        Source {
            file: File::open(&path).map_err(err)?,
            path,
            size: meta.len(),
            modified: meta.modified().map_err(err)?,
        },
    );
    Ok(Prepared {
        token,
        name,
        size: meta.len(),
        sha256: sha,
    })
}
fn sha256_hex(b: &[u8]) -> String {
    hex(&Sha256::digest(b))
}

#[tauri::command]
pub fn transfer_frame(
    state: State<'_, Transfers>,
    token: String,
    id: String,
    index: u32,
) -> Res<Response> {
    let mut sources = state.sources.lock().map_err(err)?;
    let s = sources
        .get_mut(&token)
        .ok_or("Recording no longer selected")?;
    let meta = s.path.metadata().map_err(err)?;
    if meta.len() != s.size || meta.modified().ok() != Some(s.modified) {
        return Err("The recording changed after it was offered".into());
    }
    let start = index as u64 * CHUNK;
    if start >= s.size {
        return Err("Chunk out of range".into());
    }
    let len = CHUNK.min(s.size - start) as usize;
    let mut buf = vec![0; len];
    s.file.seek(SeekFrom::Start(start)).map_err(err)?;
    s.file.read_exact(&mut buf).map_err(err)?;
    Ok(Response::new(encode_frame(&id, index, &buf)?))
}

#[tauri::command]
pub fn transfer_release(state: State<'_, Transfers>, token: String) -> Res<()> {
    state.sources.lock().map_err(err)?.remove(&token);
    Ok(())
}

#[derive(serde::Serialize)]
pub struct Check {
    existing: Option<PathBuf>,
    resume: u32,
    free: u64,
    need: u64,
    name: String,
}
#[tauri::command]
pub async fn transfer_check(
    app: AppHandle,
    dir: PathBuf,
    name: String,
    size: u64,
    sha256: String,
) -> Res<Check> {
    allowed_dir(&app, &dir)?;
    let name = sanitize_name(&name).ok_or("Unsupported recording name")?;
    if !valid_sha(&sha256) || size == 0 || size > MAX_SIZE {
        return Err("Invalid transfer offer".into());
    }
    let a = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(p) = existing_copy(&a, &dir, size, &sha256) {
            a.asset_protocol_scope().allow_file(&p).map_err(err)?;
            return Ok(Check {
                existing: Some(p),
                resume: 0,
                free: 0,
                need: 0,
                name,
            });
        }
        let part = part_path(&dir, &sha256);
        let have = part.metadata().map(|m| m.len().min(size)).unwrap_or(0);
        let resume = (have / CHUNK) as u32;
        let need = size - resume as u64 * CHUNK + SPACE_MARGIN;
        Ok(Check {
            existing: None,
            resume,
            free: free_space(&dir)?,
            need,
            name,
        })
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub fn transfer_open(
    app: AppHandle,
    state: State<'_, Transfers>,
    dir: PathBuf,
    id: String,
    name: String,
    size: u64,
    sha256: String,
) -> Res<u32> {
    allowed_dir(&app, &dir)?;
    let name = sanitize_name(&name).ok_or("Unsupported recording name")?;
    if !valid_id(&id) || !valid_sha(&sha256) || size == 0 || size > MAX_SIZE {
        return Err("Invalid transfer offer".into());
    }
    let mut sinks = state.sinks.lock().map_err(err)?;
    if sinks.contains_key(&id) || sinks.values().any(|s| s.sha == sha256 && s.dir == dir) {
        return Err("This recording is already being received".into());
    }
    let part = part_path(&dir, &sha256);
    let mut file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(&part)
        .map_err(err)?;
    let have = file.metadata().map_err(err)?.len().min(size);
    let next = (have / CHUNK) as u32;
    file.set_len(next as u64 * CHUNK).map_err(err)?;
    file.seek(SeekFrom::End(0)).map_err(err)?;
    if free_space(&dir)? < size - next as u64 * CHUNK + SPACE_MARGIN {
        return Err("Not enough free space in this folder".into());
    }
    sinks.insert(
        id,
        Sink {
            file,
            part,
            dir,
            name,
            size,
            sha: sha256,
            next,
            chunks: chunk_count(size),
        },
    );
    Ok(next)
}

/// Verify and append one frame. Returns the next expected chunk index.
fn write_frame(sinks: &mut HashMap<String, Sink>, raw: &[u8]) -> Res<u32> {
    let f = decode_frame(raw)?;
    let s = sinks.get_mut(&f.id).ok_or("Unknown transfer")?;
    if f.index != s.next {
        return Err(format!("order:{}", s.next));
    }
    let start = f.index as u64 * CHUNK;
    let expect = CHUNK.min(s.size.saturating_sub(start)) as usize;
    if f.index >= s.chunks
        || f.payload.len() != expect
        || Sha256::digest(f.payload)[..] != *f.digest
    {
        return Err(format!("corrupt:{}", s.next));
    }
    s.file.write_all(f.payload).map_err(err)?;
    s.next += 1;
    Ok(s.next)
}

#[tauri::command]
pub async fn transfer_write(
    state: State<'_, Transfers>,
    request: tauri::ipc::Request<'_>,
) -> Res<u32> {
    let tauri::ipc::InvokeBody::Raw(raw) = request.body() else {
        return Err("Expected a binary frame".into());
    };
    write_frame(&mut *state.sinks.lock().map_err(err)?, raw)
}

/// Verify the finished part against the announced SHA-256 and link it to a new name.
fn finish_part(s: Sink) -> Res<PathBuf> {
    let Sink {
        file,
        part,
        dir,
        name,
        size,
        sha,
        next,
        chunks,
    } = s;
    file.sync_all().map_err(err)?;
    drop(file);
    if next != chunks || part.metadata().map_err(err)?.len() != size {
        return Err("Transfer incomplete".into());
    }
    if sha256_file(&part, |_| ())? != sha {
        let _ = std::fs::remove_file(&part);
        return Err("Final verification failed. The partial file was removed.".into());
    }
    for n in 1..1000 {
        let dest = dir.join(candidate(&name, n));
        match std::fs::hard_link(&part, &dest) {
            Ok(()) => {
                let _ = std::fs::remove_file(&part);
                return Ok(dest);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => {
                // Filesystems without hard links: copy into a new file, never replacing one.
                let mut out = match File::create_new(&dest) {
                    Ok(f) => f,
                    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(e) => return Err(err(e)),
                };
                std::io::copy(&mut File::open(&part).map_err(err)?, &mut out).map_err(err)?;
                out.sync_all().map_err(err)?;
                let _ = std::fs::remove_file(&part);
                return Ok(dest);
            }
        }
    }
    Err("No unused filename is available".into())
}

#[tauri::command]
pub async fn transfer_finish(
    app: AppHandle,
    state: State<'_, Transfers>,
    id: String,
) -> Res<PathBuf> {
    let sink = state
        .sinks
        .lock()
        .map_err(err)?
        .remove(&id)
        .ok_or("Unknown transfer")?;
    let (size, sha) = (sink.size, sink.sha.clone());
    let dest = tauri::async_runtime::spawn_blocking(move || finish_part(sink))
        .await
        .map_err(err)??;
    app.asset_protocol_scope().allow_file(&dest).map_err(err)?;
    remember(&app, &dest, size, &sha);
    Ok(dest)
}

#[tauri::command]
pub fn transfer_abort(state: State<'_, Transfers>, id: String, discard: bool) -> Res<()> {
    if let Some(s) = state.sinks.lock().map_err(err)?.remove(&id) {
        let part = s.part.clone();
        drop(s);
        if discard {
            let _ = std::fs::remove_file(part);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sink(dir: &Path, data: &[u8]) -> Sink {
        let sha = sha256_hex(data);
        let part = part_path(dir, &sha);
        Sink {
            file: File::create(&part).unwrap(),
            part,
            dir: dir.into(),
            name: "pov.mp4".into(),
            size: data.len() as u64,
            sha,
            next: 0,
            chunks: chunk_count(data.len() as u64),
        }
    }
    #[test]
    fn sanitizes_peer_names() {
        assert_eq!(
            sanitize_name("C:\\Users\\x\\My POV.MP4").unwrap(),
            "My POV.mp4"
        );
        assert_eq!(sanitize_name("../../etc/a?b*.mkv").unwrap(), "ab.mkv");
        assert_eq!(sanitize_name("clip.mp4. . ").unwrap(), "clip.mp4");
        for bad in [
            "CON.mp4",
            "com1.mp4",
            "lpt9.mov",
            ".hidden.mp4",
            "notes.txt",
            "noext",
            "..mp4",
        ] {
            assert!(sanitize_name(bad).is_none(), "{bad}");
        }
        assert_eq!(
            sanitize_name(&format!("{}.mp4", "a".repeat(300)))
                .unwrap()
                .len(),
            104
        );
        assert_eq!(candidate("pov.mp4", 1), "pov.mp4");
        assert_eq!(candidate("pov.mp4", 3), "pov (3).mp4");
    }
    #[test]
    fn frames_verify_order_digest_and_final_hash() {
        let dir = tempfile::tempdir().unwrap();
        let data: Vec<u8> = (0..(CHUNK as usize * 2 + 777))
            .map(|i| (i * 31 % 251) as u8)
            .collect();
        let id = "0123456789abcdef0123456789abcdef";
        let mut sinks = HashMap::new();
        sinks.insert(id.to_string(), sink(dir.path(), &data));
        let frame = |i: u32| {
            let s = i as usize * CHUNK as usize;
            encode_frame(id, i, &data[s..(s + CHUNK as usize).min(data.len())]).unwrap()
        };
        assert_eq!(write_frame(&mut sinks, &frame(1)).unwrap_err(), "order:0");
        let mut bad = frame(0);
        bad[HEADER + 5] ^= 0xff;
        assert_eq!(write_frame(&mut sinks, &bad).unwrap_err(), "corrupt:0");
        for i in 0..3 {
            assert_eq!(write_frame(&mut sinks, &frame(i)).unwrap(), i + 1);
        }
        // An existing file with the same name is never replaced.
        std::fs::write(dir.path().join("pov.mp4"), b"keep").unwrap();
        let out = finish_part(sinks.remove(id).unwrap()).unwrap();
        assert_eq!(out.file_name().unwrap(), "pov (2).mp4");
        assert_eq!(std::fs::read(&out).unwrap(), data);
        assert_eq!(std::fs::read(dir.path().join("pov.mp4")).unwrap(), b"keep");
        assert!(!part_path(dir.path(), &sha256_hex(&data)).exists());
    }
    /// cargo test --release --locked transfer_throughput -- --ignored --nocapture
    #[test]
    #[ignore]
    fn transfer_throughput() {
        let dir = tempfile::tempdir().unwrap();
        let size = 256 * 1024 * 1024usize;
        let data: Vec<u8> = (0..size).map(|i| ((i * 2654435761) >> 13) as u8).collect();
        let src = dir.path().join("src.mp4");
        std::fs::write(&src, &data).unwrap();
        let t = std::time::Instant::now();
        let sha = sha256_file(&src, |_| ()).unwrap();
        let hash = t.elapsed().as_secs_f64();
        let id = "0123456789abcdef0123456789abcdef";
        let sink_dir = tempfile::tempdir().unwrap();
        let mut s = sink(sink_dir.path(), &data);
        s.sha = sha.clone();
        let mut sinks = HashMap::from([(id.to_string(), s)]);
        let mut file = File::open(&src).unwrap();
        let t = std::time::Instant::now();
        for i in 0..chunk_count(size as u64) {
            let mut buf = vec![0; CHUNK.min(size as u64 - i as u64 * CHUNK) as usize];
            file.read_exact(&mut buf).unwrap();
            write_frame(&mut sinks, &encode_frame(id, i, &buf).unwrap()).unwrap();
        }
        let frames = t.elapsed().as_secs_f64();
        let t = std::time::Instant::now();
        finish_part(sinks.remove(id).unwrap()).unwrap();
        let finish = t.elapsed().as_secs_f64();
        let mib = size as f64 / 1048576.;
        println!(
            "hash {:.0} MiB/s, read+frame+verify+write {:.0} MiB/s, final verify {:.0} MiB/s",
            mib / hash,
            mib / frames,
            mib / finish
        );
    }
    #[test]
    fn final_mismatch_removes_part() {
        let dir = tempfile::tempdir().unwrap();
        let data = vec![7u8; 1000];
        let id = "ffffffffffffffffffffffffffffffff";
        let mut s = sink(dir.path(), &data);
        s.sha = sha256_hex(b"different");
        let part = s.part.clone();
        let mut sinks = HashMap::from([(id.to_string(), s)]);
        write_frame(&mut sinks, &encode_frame(id, 0, &data).unwrap()).unwrap();
        assert!(finish_part(sinks.remove(id).unwrap()).is_err());
        assert!(!part.exists());
        assert!(free_space(dir.path()).unwrap() > 0);
    }
}
