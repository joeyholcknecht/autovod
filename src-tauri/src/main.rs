#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod align;
mod analysis;
mod downloads;
mod lobby;
mod maps;
mod players;
mod transfer;
mod updates;
use analysis::{command, Segment};
use rusqlite::Connection;
use std::{
    path::{Path, PathBuf},
    sync::atomic::{AtomicU8, Ordering::SeqCst},
    time::{Duration, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};
type Res<T> = Result<T, String>;
static JOB: AtomicU8 = AtomicU8::new(0);
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn bin(app: &AppHandle) -> Res<PathBuf> {
    Ok(app.path().resource_dir().map_err(err)?.join("bin"))
}
fn db(app: &AppHandle) -> Res<Connection> {
    let dir = app.path().app_data_dir().map_err(err)?;
    std::fs::create_dir_all(&dir).map_err(err)?;
    let db = Connection::open(dir.join("review.sqlite")).map_err(err)?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS review(id TEXT PRIMARY KEY, data TEXT NOT NULL);\n         CREATE TABLE IF NOT EXISTS media_hash(id TEXT PRIMARY KEY, size INTEGER NOT NULL, sha256 TEXT NOT NULL);",
    )
        .map_err(err)?;
    Ok(db)
}
fn identity(app: &AppHandle, path: &Path) -> Res<String> {
    if !app.asset_protocol_scope().is_allowed(path) {
        return Err("Choose a local video file".into());
    }
    file_identity(path)
}
fn file_identity(path: &Path) -> Res<String> {
    if !path.is_file()
        || !matches!(
            path.extension()
                .and_then(|s| s.to_str())
                .unwrap_or_default()
                .to_ascii_lowercase()
                .as_str(),
            "mp4" | "mov" | "webm" | "mkv"
        )
    {
        return Err("Choose a local video file".into());
    }
    let m = path.metadata().map_err(err)?;
    Ok(format!(
        "v1:{}:{}:{}",
        path.display(),
        m.len(),
        m.modified()
            .map_err(err)?
            .duration_since(UNIX_EPOCH)
            .map_err(err)?
            .as_nanos()
    ))
}
fn probe(dir: &Path, path: &Path) -> Res<f64> {
    let p = command(dir, "ffprobe")
        .args([
            "-v",
            "error",
            "-protocol_whitelist",
            "file",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=codec_type:format=duration",
            "-of",
            "csv=p=0",
        ])
        .arg(path)
        .output()
        .map_err(err)?;
    let s = String::from_utf8_lossy(&p.stdout);
    let d = s
        .lines()
        .last()
        .and_then(|n| n.parse::<f64>().ok())
        .unwrap_or_default();
    if !p.status.success() || !s.starts_with("video") || !d.is_finite() || d <= 0. {
        return Err("Video stream or duration unavailable".into());
    }
    Ok(d)
}
#[tauri::command]
async fn inspect(
    app: AppHandle,
    path: PathBuf,
    saved_id: Option<String>,
) -> Res<(String, f64, serde_json::Value)> {
    if let Some(expected) = saved_id {
        let known: bool = db(&app)?
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM review WHERE id=?)",
                [&expected],
                |r| r.get(0),
            )
            .map_err(err)?;
        if !known || file_identity(&path)? != expected {
            return Err("The saved recording has changed or moved".into());
        }
        app.asset_protocol_scope().allow_file(&path).map_err(err)?;
    }
    use rusqlite::OptionalExtension;
    let id = identity(&app, &path)?;
    let d = probe(&bin(&app)?, &path)?;
    let saved: Option<String> = db(&app)?
        .query_row("SELECT data FROM review WHERE id=?", [&id], |r| r.get(0))
        .optional()
        .map_err(err)?;
    Ok((
        id,
        d,
        serde_json::from_str(saved.as_deref().unwrap_or("null")).map_err(err)?,
    ))
}
#[tauri::command]
fn persist(app: AppHandle, id: String, data: serde_json::Value) -> Res<()> {
    let path = parse_review_path(&id).ok_or("Invalid review")?;
    if identity(&app, Path::new(&path))? != id {
        return Err("The recording changed before saving".into());
    }
    db(&app)?
        .execute(
            "INSERT OR REPLACE INTO review VALUES (?,?)",
            [id, data.to_string()],
        )
        .map_err(err)?;
    Ok(())
}
#[derive(serde::Serialize)]
struct SavedReview {
    id: String,
    path: String,
    exists: bool,
    data: serde_json::Value,
}
fn parse_review_path(id: &str) -> Option<String> {
    let rest = id.strip_prefix("v1:")?;
    let (head, _) = rest.rsplit_once(':')?;
    let (path, _) = head.rsplit_once(':')?;
    (!path.is_empty()).then(|| path.to_string())
}
#[tauri::command]
fn list_reviews(app: AppHandle) -> Res<Vec<SavedReview>> {
    let conn = db(&app)?;
    let mut stmt = conn.prepare("SELECT id, data FROM review").map_err(err)?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(err)?;
    let mut out = vec![];
    for row in rows {
        let (id, raw) = row.map_err(err)?;
        let Some(path) = parse_review_path(&id) else {
            continue;
        };
        let Ok(data) = serde_json::from_str(&raw) else {
            continue;
        };
        let exists = file_identity(Path::new(&path)).is_ok_and(|current| current == id);
        out.push(SavedReview {
            id,
            path,
            exists,
            data,
        });
    }
    Ok(out)
}
#[tauri::command]
fn control(action: String) -> Res<()> {
    let (from, to) = match action.as_str() {
        "pause" => (1, 2),
        "resume" => (2, 1),
        "cancel" => (JOB.load(SeqCst), 3),
        _ => return Err("Invalid action".into()),
    };
    if from == 0 {
        return Err("No active scan".into());
    }
    JOB.compare_exchange(from, to, SeqCst, SeqCst)
        .map_err(|_| "Scan state changed")?;
    Ok(())
}
#[derive(serde::Serialize)]
struct RosterRead {
    team_a: String,
    team_b: String,
    players_a: [String; 4],
    players_b: [String; 4],
}
#[cfg(any(windows, test))]
fn parse_roster_ocr(lines: &[String]) -> RosterRead {
    let mut team_a_words: Vec<(i32, String)> = vec![];
    let mut team_b_words: Vec<(i32, String)> = vec![];
    let mut players_a: [Vec<(i32, String)>; 4] = Default::default();
    let mut players_b: [Vec<(i32, String)>; 4] = Default::default();

    for line in lines {
        for token in line.split('|').map(str::trim).filter(|s| !s.is_empty()) {
            let Some((text, coords)) = token.rsplit_once('@') else {
                continue;
            };
            let Some((xs, ys)) = coords.split_once(',') else {
                continue;
            };
            let (Ok(x), Ok(y)) = (xs.parse::<i32>(), ys.parse::<i32>()) else {
                continue;
            };
            if (20..95).contains(&y) {
                if (150..900).contains(&x) {
                    team_a_words.push((x, text.into()));
                } else if (1650..2400).contains(&x) {
                    team_b_words.push((x, text.into()));
                }
                continue;
            }
            let row = if (125..166).contains(&y) {
                Some(0)
            } else if (166..207).contains(&y) {
                Some(1)
            } else if (207..249).contains(&y) {
                Some(2)
            } else if (249..295).contains(&y) {
                Some(3)
            } else {
                None
            };
            let Some(r) = row else { continue };
            if (148..600).contains(&x) {
                players_a[r].push((x, text.into()));
            } else if (1778..2230).contains(&x) {
                players_b[r].push((x, text.into()));
            }
        }
    }
    let join_words = |mut list: Vec<(i32, String)>| {
        list.sort_by_key(|(x, _)| *x);
        list.into_iter()
            .map(|(_, w)| w)
            .collect::<Vec<_>>()
            .join(" ")
    };
    RosterRead {
        team_a: join_words(team_a_words),
        team_b: join_words(team_b_words),
        players_a: players_a.map(join_words),
        players_b: players_b.map(join_words),
    }
}
#[tauri::command]
async fn read_roster(app: AppHandle, path: PathBuf, t: f64) -> Res<RosterRead> {
    identity(&app, &path)?;
    let dir = bin(&app)?;
    #[cfg(not(windows))]
    {
        let _ = (dir, t);
        Err("Auto-read requires Windows OCR".into())
    }
    #[cfg(windows)]
    tauri::async_runtime::spawn_blocking(move || {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        let tmp = tempfile::Builder::new()
            .suffix(".png")
            .tempfile()
            .map_err(err)?;
        let status = command(&dir, "ffmpeg")
            .args([
                "-v",
                "error",
                "-y",
                "-ss",
                &format!("{:.2}", t.max(0.0)),
                "-i",
            ])
            .arg(&path)
            .args([
                "-frames:v",
                "1",
                "-vf",
                "scale=1280:720,crop=1280:180:0:0,scale=2560:360",
            ])
            .arg(tmp.path())
            .status()
            .map_err(err)?;
        if !status.success() {
            return Err("Failed to extract HUD frame".into());
        }
        let img = tmp.path().to_string_lossy().replace('\'', "''");
        let ps = format!(
            "Add-Type -AssemblyName System.Runtime.WindowsRuntime; \
            [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime] | Out-Null; \
            [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null; \
            [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null; \
            $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {{ $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.IsGenericMethod }} | Select-Object -First 1; \
            function Await($op, $type) {{ $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(); $t.Result }}; \
            $f = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync('{img}')) ([Windows.Storage.StorageFile]); \
            $s = Await ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream]); \
            $d = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($s)) ([Windows.Graphics.Imaging.BitmapDecoder]); \
            $b = Await ($d.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap]); \
            $e = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages(); \
            $r = Await ($e.RecognizeAsync($b)) ([Windows.Media.Ocr.OcrResult]); \
            foreach ($l in $r.Lines) {{ ($l.Words | ForEach-Object {{ \"$($_.Text)@$([int]$_.BoundingRect.X),$([int]$_.BoundingRect.Y)\" }}) -join ' | ' }}"
        );
        let out = Command::new("powershell")
            .creation_flags(0x08000000)
            .args(["-NoProfile", "-Command", &ps])
            .output()
            .map_err(err)?;
        if !out.status.success() {
            return Err("Windows OCR unavailable".into());
        }
        let lines: Vec<String> = String::from_utf8_lossy(&out.stdout)
            .lines()
            .map(str::to_string)
            .collect();
        Ok(parse_roster_ocr(&lines))
    })
    .await
    .map_err(err)?
}
fn to_base64(bytes: &[u8]) -> String {
    const TBL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for c in bytes.chunks(3) {
        let b0 = c[0] as usize;
        let b1 = *c.get(1).unwrap_or(&0) as usize;
        let b2 = *c.get(2).unwrap_or(&0) as usize;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TBL[(n >> 18) & 63] as char);
        out.push(TBL[(n >> 12) & 63] as char);
        out.push(if c.len() > 1 {
            TBL[(n >> 6) & 63] as char
        } else {
            '='
        });
        out.push(if c.len() > 2 {
            TBL[n & 63] as char
        } else {
            '='
        });
    }
    out
}
#[derive(serde::Serialize)]
#[serde(untagged)]
enum PlayerHit {
    Standard([u16; 3]),
    Carrier([u16; 4]),
}

#[tauri::command]
async fn track_players(
    app: AppHandle,
    path: PathBuf,
    start: u32,
    seconds: u32,
    tactical: Option<String>,
) -> Res<Vec<Vec<PlayerHit>>> {
    use std::io::Read;
    identity(&app, &path)?;
    if !(1..=30).contains(&seconds) {
        return Err("Choose a player scan of 1 to 30 seconds".into());
    }
    let dir = bin(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut child = command(&dir, "ffmpeg")
            .args([
                "-v",
                "error",
                "-threads",
                "4",
                "-ss",
                &start.to_string(),
                "-i",
            ])
            .arg(path)
            .args([
                "-an",
                "-vf",
                "fps=2:start_time=0:round=up,scale=1920:1080,crop=576:360:0:704,format=gray",
                "-frames:v",
                &(seconds * 2).to_string(),
                "-f",
                "rawvideo",
                "-",
            ])
            .stdout(std::process::Stdio::piped())
            .spawn()
            .map_err(err)?;
        let mut out = Vec::new();
        let mut frame = vec![0u8; 576 * 360];
        let mut pipe = child.stdout.take().unwrap();
        let mut partial = Vec::new();
        let mut badges = Vec::new();
        let snd = tactical.as_deref() == Some("snd");
        while pipe.read_exact(&mut frame).is_ok() {
            if tactical.is_some() {
                let mut candidates = Vec::new();
                out.push(players::scan(&frame, Some(&mut candidates)));
                partial.push(candidates);
                if snd {
                    badges.push(frame.clone());
                }
            } else {
                out.push(players::locate(&frame));
            }
        }
        drop(pipe);
        if !child.wait().map_err(err)?.success() || out.is_empty() {
            return Err("Unable to decode player positions".into());
        }
        if tactical.is_some() {
            players::recover(&mut out, &partial);
        }
        Ok(out
            .into_iter()
            .enumerate()
            .map(|(i, mut hits)| {
                let carrier = if snd {
                    players::align_carrier(&badges[i], &mut hits)
                } else {
                    None
                };
                hits.into_iter()
                    .map(|h| {
                        if Some(h[0]) == carrier {
                            PlayerHit::Carrier([h[0], h[1], h[2], 1])
                        } else {
                            PlayerHit::Standard(h)
                        }
                    })
                    .collect()
            })
            .collect())
    })
    .await
    .map_err(err)?
}
#[tauri::command]
async fn read_minimap(app: AppHandle, path: PathBuf, t: f64) -> Res<String> {
    identity(&app, &path)?;
    let dir = bin(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let out = command(&dir, "ffmpeg")
            .args(["-v", "error", "-ss", &format!("{:.2}", t.max(0.0)), "-i"])
            .arg(&path)
            .args([
                "-frames:v",
                "1",
                "-vf",
                "scale=1280:720,crop=384:240:0:470,scale=192:120",
                "-f",
                "image2pipe",
                "-vcodec",
                "png",
                "-",
            ])
            .output()
            .map_err(err)?;
        if !out.status.success() || out.stdout.is_empty() {
            return Err("Failed to capture minimap".into());
        }
        Ok(format!("data:image/png;base64,{}", to_base64(&out.stdout)))
    })
    .await
    .map_err(err)?
}
#[tauri::command]
fn hwaccels(app: AppHandle) -> Res<Vec<String>> {
    Ok(analysis::hwaccels(&bin(&app)?))
}
#[tauri::command]
async fn analyze(
    app: AppHandle,
    path: PathBuf,
    threads: u8,
    fast: Option<bool>,
    hwaccel: Option<String>,
) -> Res<Vec<Segment>> {
    identity(&app, &path)?;
    let dir = bin(&app)?;
    JOB.compare_exchange(0, 1, SeqCst, SeqCst)
        .map_err(|_| "Scan already running")?;
    tauri::async_runtime::spawn_blocking(move || {
        struct Reset;
        impl Drop for Reset {
            fn drop(&mut self) {
                JOB.store(0, SeqCst);
            }
        }
        let _reset = Reset;
        let d = probe(&dir, &path)?;
        analysis::scan(
            &dir,
            &path,
            d,
            threads,
            fast.unwrap_or(false),
            hwaccel.as_deref(),
            |n| {
                while JOB.load(SeqCst) == 2 {
                    std::thread::sleep(Duration::from_millis(100))
                }
                if n % 5 == 0 {
                    let _ = app.emit("progress", n as f64 / d);
                }
                JOB.load(SeqCst) != 3
            },
        )
    })
    .await
    .map_err(err)?
}
#[derive(serde::Deserialize)]
struct Cut {
    a: f64,
    b: f64,
    #[serde(default)]
    label: String,
    #[serde(default)]
    note: String,
    #[serde(default, rename = "cropX")]
    crop_x: Option<u8>,
}

#[derive(serde::Deserialize, Clone, Copy, Default)]
#[serde(rename_all = "lowercase")]
enum Layout {
    #[default]
    Original,
    Fit,
    Fill,
}
fn srt_time(sec: f64) -> String {
    let ms = (sec.max(0.0) * 1000.0).round() as u64;
    let h = ms / 3_600_000;
    let m = (ms / 60_000) % 60;
    let s = (ms / 1_000) % 60;
    let rem = ms % 1_000;
    format!("{h:02}:{m:02}:{s:02},{rem:03}")
}
fn render(
    dir: &Path,
    path: &Path,
    dest: &Path,
    cuts: Vec<Cut>,
    captions: bool,
    layout: Layout,
    report: impl Fn(f64),
) -> Res<()> {
    use std::io::{BufRead, BufReader};
    let d = probe(dir, path)?;
    if cuts.is_empty()
        || cuts.len() > 1000
        || cuts
            .iter()
            .any(|c| !(0. <= c.a && c.a < c.b && c.b <= d + 0.05))
        || dest.exists()
        || dest
            .extension()
            .is_none_or(|x| !x.eq_ignore_ascii_case("mp4"))
    {
        return Err("Check clip times and choose an unused .mp4 name".into());
    }
    let tmp = tempfile::tempdir_in(dest.parent().ok_or("Missing output folder")?).map_err(err)?;
    let total: f64 = cuts.iter().map(|c| c.b - c.a).sum();
    let mut done = 0.;
    let mut list = String::new();
    for (i, c) in cuts.iter().enumerate() {
        let name = format!("{i}.mp4");
        let dur = c.b - c.a;
        let text = match (c.label.trim(), c.note.trim()) {
            ("", "") => String::new(),
            (l, "") => l.to_string(),
            ("", n) => n.to_string(),
            (l, n) => format!("{l} — {n}"),
        };
        let sub_name = format!("c{i}.srt");
        let use_sub = captions && !text.is_empty();
        if use_sub {
            let srt = format!("1\n00:00:00,000 --> {}\n{}\n", srt_time(dur), text);
            std::fs::write(tmp.path().join(&sub_name), srt).map_err(err)?;
        }
        let mut cmd = command(dir, "ffmpeg");
        cmd.current_dir(tmp.path())
            .args([
                "-nostdin",
                "-v",
                "error",
                "-protocol_whitelist",
                "file",
                "-ss",
                &c.a.to_string(),
                "-i",
            ])
            .arg(path)
            .args(["-t", &dur.to_string(), "-map", "0:v:0", "-map", "0:a:0?"]);
        let mut filters = match layout {
            Layout::Original => String::new(),
            Layout::Fill => format!("scale=1080:1920:force_original_aspect_ratio=increase:force_divisible_by=2,crop=1080:1920:(iw-ow)*{}/100:(ih-oh)/2,setsar=1",c.crop_x.unwrap_or(50).min(100)),
            Layout::Fit => concat!(
              "split=2[base][front];[base]scale=270:480:force_original_aspect_ratio=increase,",
              "crop=270:480,gblur=sigma=14,eq=brightness=-0.15,scale=1080:1920,setsar=1[bg];",
              "[front]scale=1080:1920:force_original_aspect_ratio=decrease:force_divisible_by=2,",
              "setsar=1[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2:shortest=1"
            ).to_string(),
        };
        if use_sub {
            if !filters.is_empty() {
                filters.push(',');
            }
            let size = if matches!(layout, Layout::Original) {
                20
            } else {
                12
            };
            filters.push_str(&format!("subtitles={sub_name}:force_style='FontSize={size},PrimaryColour=&H00FFFFFF,BackColour=&H99000000,BorderStyle=3'"));
        }
        if !filters.is_empty() {
            cmd.args(["-vf", &filters]);
        }
        let mut child = cmd
            .stdout(std::process::Stdio::piped())
            .args([
                "-progress",
                "pipe:1",
                "-nostats",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "19",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                &name,
            ])
            .spawn()
            .map_err(err)?;
        let pipe = BufReader::new(child.stdout.take().unwrap());
        for line in pipe.lines().map_while(Result::ok) {
            if let Some(us) = line
                .strip_prefix("out_time_us=")
                .and_then(|s| s.parse::<u64>().ok())
            {
                let elapsed = (us as f64 / 1_000_000.).min(dur);
                report(((done + elapsed) / total).min(0.99));
            }
        }
        done += dur;
        if !child.wait().map_err(err)?.success() {
            return Err(format!("Clip {} failed", i + 1));
        }
        list.push_str(&format!("file '{name}'\n"));
    }
    std::fs::write(tmp.path().join("list.txt"), list).map_err(err)?;
    if !command(dir, "ffmpeg")
        .current_dir(tmp.path())
        .args([
            "-v",
            "error",
            "-f",
            "concat",
            "-safe",
            "1",
            "-i",
            "list.txt",
            "-c",
            "copy",
            "-movflags",
            "+faststart",
            "out.mp4",
        ])
        .status()
        .map_err(err)?
        .success()
    {
        return Err("Reel assembly failed".into());
    }
    std::fs::hard_link(tmp.path().join("out.mp4"), dest).map_err(err)?;
    report(1.);
    Ok(())
}
#[tauri::command]
async fn export(
    app: AppHandle,
    path: PathBuf,
    dest: PathBuf,
    cuts: Vec<Cut>,
    captions: Option<bool>,
    layout: Option<Layout>,
) -> Res<()> {
    identity(&app, &path)?;
    if !app.asset_protocol_scope().is_allowed(&dest) {
        return Err("Select a destination".into());
    }
    let dir = bin(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        render(
            &dir,
            &path,
            &dest,
            cuts,
            captions.unwrap_or(false),
            layout.unwrap_or_default(),
            |fraction| {
                let _ = app.emit("progress", fraction);
            },
        )
    })
    .await
    .map_err(err)?
}
#[tauri::command]
fn write_reel(app: AppHandle, dest: PathBuf, cuts: Vec<serde_json::Value>) -> Res<()> {
    if !app.asset_protocol_scope().is_allowed(&dest)
        || dest
            .extension()
            .is_none_or(|e| !e.eq_ignore_ascii_case("json"))
    {
        return Err("Select an unused JSON filename".into());
    }
    let file = std::fs::File::create_new(dest).map_err(err)?;
    serde_json::to_writer_pretty(file, &cuts).map_err(err)
}
#[tauri::command]
fn startup(app: AppHandle) -> Option<PathBuf> {
    let path = std::path::absolute(std::env::args_os().nth(1)?).ok()?;
    if !path.is_file() {
        return None;
    }
    app.asset_protocol_scope().allow_file(&path).ok()?;
    Some(path)
}
type CoachSpec = (String, Vec<(String, String)>, serde_json::Value);
fn coach_request(
    provider: &str,
    model: &str,
    api_key: &str,
    prompt: &str,
    context: &str,
) -> Res<CoachSpec> {
    if provider != "ollama" && api_key.trim().chars().any(|c| !c.is_ascii_graphic()) {
        return Err("Invalid API key characters".into());
    }
    let system = "You are a competitive Call of Duty coach. Base every insight strictly on the provided observed match statistics. Never invent timestamps or stats.";
    let user_msg = format!("{prompt}\n\nObserved match data:\n{context}");
    let clean_model: String = model
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':'))
        .collect();
    if clean_model.is_empty() {
        return Err("Enter a valid model name".into());
    }
    match provider {
        "ollama" => Ok((
            "http://127.0.0.1:11434/api/chat".into(),
            vec![("Content-Type".into(), "application/json".into())],
            serde_json::json!({
                "model": clean_model,
                "stream": false,
                "messages": [
                    { "role": "system", "content": system },
                    { "role": "user", "content": user_msg }
                ]
            }),
        )),
        "openai" => {
            if api_key.trim().is_empty() {
                return Err("API key required for OpenAI".into());
            }
            Ok((
                "https://api.openai.com/v1/chat/completions".into(),
                vec![
                    ("Content-Type".into(), "application/json".into()),
                    ("Authorization".into(), format!("Bearer {}", api_key.trim())),
                ],
                serde_json::json!({
                    "model": clean_model,
                    "messages": [
                        { "role": "system", "content": system },
                        { "role": "user", "content": user_msg }
                    ]
                }),
            ))
        }
        "anthropic" => {
            if api_key.trim().is_empty() {
                return Err("API key required for Anthropic".into());
            }
            Ok((
                "https://api.anthropic.com/v1/messages".into(),
                vec![
                    ("Content-Type".into(), "application/json".into()),
                    ("x-api-key".into(), api_key.trim().into()),
                    ("anthropic-version".into(), "2023-06-01".into()),
                ],
                serde_json::json!({
                    "model": clean_model,
                    "max_tokens": 1024,
                    "system": system,
                    "messages": [{ "role": "user", "content": user_msg }]
                }),
            ))
        }
        "gemini" => {
            if api_key.trim().is_empty() {
                return Err("API key required for Gemini".into());
            }
            Ok((
                format!(
                    "https://generativelanguage.googleapis.com/v1beta/models/{clean_model}:generateContent"
                ),
                vec![
                    ("Content-Type".into(), "application/json".into()),
                    ("x-goog-api-key".into(), api_key.trim().into()),
                ],
                serde_json::json!({
                    "systemInstruction": { "parts": [{ "text": system }] },
                    "contents": [{ "role": "user", "parts": [{ "text": user_msg }] }]
                }),
            ))
        }
        _ => Err("Unsupported provider".into()),
    }
}
fn extract_coach_reply(provider: &str, body: &serde_json::Value) -> Res<String> {
    if let Some(err_msg) = body
        .get("error")
        .and_then(|e| e.get("message").or(Some(e)))
        .and_then(|v| v.as_str())
    {
        return Err(err_msg.to_string());
    }
    let text = match provider {
        "ollama" => body.pointer("/message/content").and_then(|v| v.as_str()),
        "openai" => body
            .pointer("/choices/0/message/content")
            .and_then(|v| v.as_str()),
        "anthropic" => body.pointer("/content/0/text").and_then(|v| v.as_str()),
        "gemini" => body
            .pointer("/candidates/0/content/parts/0/text")
            .and_then(|v| v.as_str()),
        _ => None,
    };
    text.map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Unexpected response from provider".into())
}
// Pass the key and request via stdin, keeping them out of process arguments.
fn coach_config(headers: Vec<(String, String)>, payload: serde_json::Value) -> String {
    let mut config = String::new();
    for (key, value) in headers {
        let quoted = serde_json::Value::String(format!("{key}: {value}"));
        config.push_str(&format!("header = {quoted}\n"));
    }
    let quoted = serde_json::Value::String(payload.to_string());
    config.push_str(&format!("data-binary = {quoted}\n"));
    config
}
#[tauri::command]
async fn ask_coach(
    provider: String,
    model: String,
    api_key: String,
    prompt: String,
    context: String,
) -> Res<String> {
    let (url, headers, payload) = coach_request(&provider, &model, &api_key, &prompt, &context)?;
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Write;
        use std::process::{Command, Stdio};
        let curl = if cfg!(windows) { "curl.exe" } else { "curl" };
        let mut cmd = Command::new(curl);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let config = coach_config(headers, payload);
        cmd.args([
            "-q",
            "-sS",
            "--max-time",
            "45",
            "--url",
            &url,
            "--config",
            "-",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
        let mut child = cmd.spawn().map_err(err)?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(config.as_bytes()).map_err(err)?;
        }
        let out = child.wait_with_output().map_err(err)?;
        if !out.status.success() {
            let msg = String::from_utf8_lossy(&out.stderr);
            return Err(if msg.trim().is_empty() {
                "Coach request failed".into()
            } else {
                msg.trim().to_string()
            });
        }
        let json: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(err)?;
        extract_coach_reply(&provider, &json)
    })
    .await
    .map_err(err)?
}
// Ask the OS for the outbound interface only. UDP connect does not send a packet.
#[tauri::command]
fn room_lan_address() -> Res<String> {
    use std::net::{IpAddr, UdpSocket};
    let socket = UdpSocket::bind("0.0.0.0:0").map_err(err)?;
    socket.connect("192.0.2.1:9").map_err(err)?;
    match socket.local_addr().map_err(err)?.ip() {
        IpAddr::V4(ip) if ip.is_private() => Ok(ip.to_string()),
        _ => Err("No private IPv4 route. Use manual invite exchange instead.".into()),
    }
}
fn main() {
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .plugin(tauri_plugin_dialog::init())
        .manage(transfer::Transfers::default())
        .manage(lobby::Lobby::default())
        .invoke_handler(tauri::generate_handler![
            updates::check_release,
            updates::install_release,
            downloads::download_vod,
            downloads::save_download_scan,
            write_reel,
            room_lan_address,
            lobby::lobby_start,
            lobby::lobby_stop,
            lobby::lobby_exchange,
            startup,
            inspect,
            persist,
            list_reviews,
            ask_coach,
            read_roster,
            read_minimap,
            maps::map_layer,
            maps::import_maps,
            track_players,
            hwaccels,
            analyze,
            control,
            export,
            transfer::transfer_prepare,
            transfer::transfer_frame,
            transfer::transfer_release,
            transfer::transfer_check,
            transfer::transfer_open,
            transfer::transfer_write,
            transfer::transfer_finish,
            transfer::transfer_abort,
            align::align_audio,
            align::media_clock
        ])
        .run(tauri::generate_context!())
        .expect("Desktop initialization failed");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn coach_config_keeps_user_text_in_one_quoted_payload() {
        assert!(coach_request("openai", "model", "test\nBad: value", "q", "context").is_err());
        let (_, headers, body) = coach_request(
            "openai",
            "model",
            "demo",
            "hello\n\"url = remote",
            "context",
        )
        .unwrap();
        let config = coach_config(headers, body.clone());
        assert_eq!(config.lines().count(), 3);
        let data = config
            .lines()
            .last()
            .unwrap()
            .strip_prefix("data-binary = ")
            .unwrap();
        assert_eq!(
            serde_json::from_str::<String>(data).unwrap(),
            body.to_string()
        );
    }
    #[test]
    fn encodes_base64() {
        assert_eq!(to_base64(b"Man"), "TWFu");
        assert_eq!(to_base64(b"Ma"), "TWE=");
        assert_eq!(to_base64(b"M"), "TQ==");
    }
    #[test]
    fn parses_roster_ocr_lines() {
        let lines = vec![
            "2@129,184 | ALLUKA@156,184".to_string(),
            "3@129,228 | SIMP@157,228".to_string(),
            "PARIS@1700,41 | GENTLE@1810,41 | MATES@1960,41".to_string(),
            "5@1760,142 | ABUZAH@1787,142".to_string(),
        ];
        let r = parse_roster_ocr(&lines);
        assert_eq!(r.team_b, "PARIS GENTLE MATES");
        assert_eq!(r.players_a[1], "ALLUKA");
        assert_eq!(r.players_a[2], "SIMP");
        assert_eq!(r.players_b[0], "ABUZAH");
    }
    #[test]
    fn builds_and_extracts_coach_requests() {
        assert!(coach_request("openai", "gpt-4o-mini", "", "hi", "ctx").is_err());
        let (url, headers, body) = coach_request("ollama", "llama3.2", "", "hi", "ctx").unwrap();
        assert!(url.starts_with("http://127.0.0.1:11434"));
        assert_eq!(headers.len(), 1);
        assert_eq!(body["model"], "llama3.2");
        assert_eq!(
            extract_coach_reply(
                "ollama",
                &serde_json::json!({ "message": { "content": "Hold P2" } })
            )
            .unwrap(),
            "Hold P2"
        );
        let (g_url, g_headers, _) =
            coach_request("gemini", "gemini-2.5-flash", "k123", "hi", "ctx").unwrap();
        assert!(!g_url.contains("k123"));
        assert!(g_headers
            .iter()
            .any(|(k, v)| k == "x-goog-api-key" && v == "k123"));
    }
    #[test]
    fn parses_review_id_paths() {
        assert_eq!(
            parse_review_path(r"v1:C:\Users\demo\match.mp4:12345:67890"),
            Some(r"C:\Users\demo\match.mp4".into())
        );
        assert_eq!(parse_review_path("invalid"), None);
    }
    #[test]
    #[ignore = "set AUTOVOD_TEST_VIDEO to a local clip with audio"]
    fn local_portrait_check() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("bin");
        let source = PathBuf::from(std::env::var_os("AUTOVOD_TEST_VIDEO").unwrap());
        let temp = tempfile::tempdir().unwrap();
        for layout in [Layout::Fit, Layout::Fill] {
            let dest = temp.path().join(if matches!(layout, Layout::Fit) {
                "fit.mp4"
            } else {
                "fill.mp4"
            });
            let cut = Cut {
                a: 0.,
                b: 2.,
                label: "Highlight".into(),
                note: "Test".into(),
                crop_x: Some(65),
            };
            render(&dir, &source, &dest, vec![cut], true, layout, |_| {}).unwrap();
            assert!((probe(&dir, &dest).unwrap() - 2.).abs() < 0.2);
            let out = command(&dir, "ffprobe")
                .args([
                    "-v",
                    "error",
                    "-show_entries",
                    "stream=codec_name,width,height,avg_frame_rate",
                    "-of",
                    "csv=p=0",
                ])
                .arg(dest)
                .output()
                .unwrap();
            let streams = String::from_utf8_lossy(&out.stdout);
            println!("{streams}");
            assert!(streams.contains("h264,1080,1920") && streams.contains("aac"));
        }
    }
    #[test]
    fn real_decode_transitions_and_reel() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("bin");
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("input file.mp4");
        let dest = temp.path().join("review reel.mp4");
        let filter = [(26, 30), (433, 30), (280, 30)]
            .map(|(x, y)| {
                format!(
                    "drawbox=x={x}:y={y}:w=50:h=4:color=white:t=fill:enable='between(t,1.8,6.8)'"
                )
            })
            .join(",");
        assert!(command(&dir, "ffmpeg")
            .args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=black:size=640x360:rate=10:duration=9",
                "-f",
                "lavfi",
                "-i",
                "sine=duration=9",
                "-vf",
                &filter,
                "-c:v",
                "libx264",
                "-c:a",
                "aac"
            ])
            .arg(&source)
            .status()
            .unwrap()
            .success());
        let r = analysis::scan(&dir, &source, 9., 2, false, None, |_| true).unwrap();
        assert_eq!(r.len(), 3);
        assert_eq!((r[1].a, r[1].b), (2., 7.));
        assert_eq!(r[1].label, "Gameplay");
        assert!(analysis::scan(&dir, &source, 9., 2, false, None, |_| false).is_err());
        assert!(render(
            &dir,
            &source,
            &dest,
            vec![Cut {
                a: 3.,
                b: 2.,
                label: String::new(),
                note: String::new(),
                crop_x: None,
            }],
            false,
            Layout::Original,
            |_| {}
        )
        .is_err());
        let progress = std::cell::RefCell::new(Vec::new());
        render(
            &dir,
            &source,
            &dest,
            vec![
                Cut {
                    a: 1.,
                    b: 3.,
                    label: "P1 break".into(),
                    note: String::new(),
                    crop_x: None,
                },
                Cut {
                    a: 5.,
                    b: 8.,
                    label: String::new(),
                    note: String::new(),
                    crop_x: None,
                },
            ],
            true,
            Layout::Original,
            |p| progress.borrow_mut().push(p),
        )
        .unwrap();
        let progress = progress.into_inner();
        assert!(progress.iter().any(|&p| p > 0. && p < 1.));
        assert_eq!(progress.last(), Some(&1.));
        assert!(progress.windows(2).all(|pair| pair[0] <= pair[1]));
        for (i, layout) in [Layout::Fit, Layout::Fill].into_iter().enumerate() {
            let output = temp.path().join(format!("portrait-{i}.mp4"));
            let clips = [1., 4.]
                .map(|a| Cut {
                    a,
                    b: a + 0.5,
                    label: "Break".into(),
                    note: String::new(),
                    crop_x: Some(25),
                })
                .into_iter()
                .collect();
            render(&dir, &source, &output, clips, true, layout, |_| {}).unwrap();
            assert!((probe(&dir, &output).unwrap() - 1.).abs() < 0.2);
            let streams = command(&dir, "ffprobe")
                .args([
                    "-v",
                    "error",
                    "-show_entries",
                    "stream=codec_name,width,height",
                    "-of",
                    "csv=p=0",
                ])
                .arg(output)
                .output()
                .unwrap();
            let info = String::from_utf8_lossy(&streams.stdout);
            assert!(
                info.contains("h264,1080,1920") && info.contains("aac"),
                "{info}"
            );
        }
        assert!((probe(&dir, &dest).unwrap() - 5.).abs() < 0.2);
        assert!(render(
            &dir,
            &source,
            &dest,
            vec![Cut {
                a: 0.,
                b: 1.,
                label: String::new(),
                note: String::new(),
                crop_x: None,
            }],
            false,
            Layout::Original,
            |_| {}
        )
        .is_err());
        let audio = command(&dir, "ffprobe")
            .args([
                "-v",
                "error",
                "-select_streams",
                "a:0",
                "-show_entries",
                "stream=codec_name",
                "-of",
                "csv=p=0",
            ])
            .arg(dest)
            .output()
            .unwrap();
        assert_eq!(String::from_utf8_lossy(&audio.stdout).trim(), "aac");
    }
}
