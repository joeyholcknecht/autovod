use crate::{bin, db, err, identity, Res};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::{ipc::Channel, AppHandle, Manager};

const SCRIPT: &str = concat!(
    include_str!("../../downloader/engine.mjs"),
    "\n",
    include_str!("../../downloader/worker.inc.mjs")
);
static ACTIVE: AtomicBool = AtomicBool::new(false);
const BLANK: &str = r#"{"ranges":[],"clips":[]}"#;

fn home(app: &AppHandle) -> Res<PathBuf> {
    let exe = std::env::current_exe().map_err(err)?;
    let base = exe.parent().ok_or("Missing executable directory")?;
    let mut dirs = vec![base.join("downloader")];
    if cfg!(debug_assertions) {
        dirs.push(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .unwrap()
                .join("downloader"),
        );
    }
    dirs.push(
        app.path()
            .app_local_data_dir()
            .map_err(err)?
            .join("downloader"),
    );
    dirs.into_iter()
        .find(|p| p.join("bin/yt-dlp.exe").is_file())
        .ok_or_else(|| {
            "Missing yt-dlp. Run downloader/Update.ps1 with -ForInstalledApp for installed builds, or see the README for source builds.".into()
        })
}
fn valid_id(id: &str) -> bool {
    (id.len() == 11
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
        || id.strip_prefix("twitch-vod-").is_some_and(|n| {
            (1..=20).contains(&n.len())
                && !n.starts_with('0')
                && n.bytes().all(|b| b.is_ascii_digit())
        })
}
fn worker(
    home: &Path,
    media: &Path,
    id: &str,
    profile: &str,
    report: impl Fn(Value),
) -> Res<(PathBuf, bool)> {
    if !valid_id(id) || !matches!(profile, "1080p60" | "best" | "720p") {
        return Err("Invalid video or quality".into());
    }
    let mut cmd = Command::new("node");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd
        .args(["--input-type=module", "--eval", SCRIPT])
        .env("AUTOVOD_WORKER_HOME", home)
        .env("AUTOVOD_MEDIA", media)
        .env_remove("NODE_OPTIONS")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Cannot start local Node.js downloader: {e}"))?;
    let write = child
        .stdin
        .take()
        .unwrap()
        .write_all(json!({"id":id,"profile":profile}).to_string().as_bytes());
    let mut result = None;
    let mut error = None;
    for line in BufReader::new(child.stdout.take().unwrap())
        .lines()
        .map_while(Result::ok)
    {
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if let Some(name) = v["filename"].as_str() {
            result = Some((name.to_owned(), v["skipped"] == true));
        } else if let Some(msg) = v["error"].as_str() {
            error = Some(msg.to_owned());
        } else if v["status"].is_string() {
            report(v);
        }
    }
    let status = child.wait().map_err(err)?;
    write.map_err(err)?;
    if !status.success() {
        return Err(error
            .unwrap_or_else(|| "Download failed. Check Node.js 24 and the media tools.".into()));
    }
    let (filename, skipped) = result.ok_or("No verified recording")?;
    let folder = home.parent().ok_or("No output folder")?.join("footage");
    if filename.contains(['/', '\\', ':']) || !filename.ends_with(&format!(" [{id}].mp4")) {
        return Err("Unexpected download name".into());
    }
    let file = folder.join(filename);
    let meta = file.symlink_metadata().map_err(err)?;
    if !meta.is_file() || meta.file_type().is_symlink() {
        return Err("Expected a local video file".into());
    }
    Ok((file, skipped))
}

#[tauri::command]
pub async fn download_vod(
    app: AppHandle,
    id: String,
    profile: String,
    updates: Channel<Value>,
) -> Res<Value> {
    let home = home(&app)?;
    let media = bin(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        if ACTIVE.swap(true, Ordering::SeqCst) {
            return Err("A download is already running".into());
        }
        struct Release;
        impl Drop for Release {
            fn drop(&mut self) {
                ACTIVE.store(false, Ordering::SeqCst);
            }
        }
        let _release = Release;
        let (file, skipped) = worker(&home, &media, &id, &profile, |v| {
            let _ = updates.send(v);
        })?;
        app.asset_protocol_scope().allow_file(&file).map_err(err)?;
        let key = identity(&app, &file)?;
        let conn = db(&app)?;
        conn.execute(
            "INSERT OR IGNORE INTO review(id,data) VALUES(?,?)",
            rusqlite::params![key, BLANK],
        )
        .map_err(err)?;
        let blank: bool = conn
            .query_row(
                "SELECT data=? FROM review WHERE id=?",
                rusqlite::params![BLANK, key],
                |row| row.get(0),
            )
            .map_err(err)?;
        Ok(json!({"path":file,"reviewId":key,"skipped":skipped,"blank":blank}))
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub fn save_download_scan(app: AppHandle, path: PathBuf, id: String, data: Value) -> Res<()> {
    if identity(&app, &path)? != id {
        return Err("Source changed during scan".into());
    }
    let changed = db(&app)?
        .execute(
            "UPDATE review SET data=? WHERE id=? AND data=?",
            rusqlite::params![data.to_string(), id, BLANK],
        )
        .map_err(err)?;
    if changed != 1 {
        return Err("Existing review preserved".into());
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrict_downloads() {
        assert!(valid_id("twitch-vod-123"));
        assert!(valid_id("ab_cd-12345"));
        assert!(!valid_id("twitch-vod-0"));
        assert!(!valid_id("https://twitch.tv/videos/1"));
        assert!(!valid_id("../bad_link"));
    }
}
