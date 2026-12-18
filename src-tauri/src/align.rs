//! POV alignment evidence: audio onset cross-correlation and recording clocks.
//!
//! Offsets follow the multi-POV convention: pov_time = master_time + offset.
use crate::{analysis::command, bin, err, identity, Res};
use std::{path::Path, process::Stdio, time::UNIX_EPOCH};
use tauri::AppHandle;

const RATE: u32 = 8000;
const COARSE: usize = 40; // 200 envelope samples per second
const FINE: usize = 8; // 1000 envelope samples per second

fn decode(bin: &Path, path: &Path, start: f64, len: f64) -> Res<Vec<f32>> {
    let out = command(bin, "ffmpeg")
        .args(["-v", "error", "-nostdin", "-protocol_whitelist", "file"])
        .args([
            "-ss",
            &format!("{start:.3}"),
            "-t",
            &format!("{len:.3}"),
            "-i",
        ])
        .arg(path)
        .args([
            "-vn",
            "-ac",
            "1",
            "-ar",
            &RATE.to_string(),
            "-f",
            "s16le",
            "-",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .map_err(err)?;
    if !out.status.success() {
        return Err("Audio unavailable for alignment".into());
    }
    Ok(out
        .stdout
        .as_chunks::<2>()
        .0
        .iter()
        .map(|b| i16::from_le_bytes(*b) as f32 / 32768.)
        .collect())
}

/// Half-wave rectified log-energy differences. Robust to different volume levels.
pub fn onset(samples: &[f32], hop: usize) -> Vec<f32> {
    let energy: Vec<f32> = samples
        .chunks(hop)
        .map(|c| (1e-4 + c.iter().map(|s| s * s).sum::<f32>() / c.len() as f32).ln())
        .collect();
    let mut out = vec![0.; energy.len()];
    for i in 1..energy.len() {
        out[i] = (energy[i] - energy[i - 1]).max(0.);
    }
    out
}

/// Normalized cross-correlation of `template` against every lag of `search`.
pub fn ncc(template: &[f32], search: &[f32]) -> Vec<f32> {
    let n = template.len();
    if n < 2 || search.len() < n {
        return vec![];
    }
    let mean = template.iter().sum::<f32>() / n as f32;
    let t: Vec<f32> = template.iter().map(|v| v - mean).collect();
    let tn = t.iter().map(|v| v * v).sum::<f32>().sqrt();
    let (mut s1, mut s2) = (vec![0f64; search.len() + 1], vec![0f64; search.len() + 1]);
    for (i, v) in search.iter().enumerate() {
        s1[i + 1] = s1[i] + *v as f64;
        s2[i + 1] = s2[i] + (*v as f64) * (*v as f64);
    }
    (0..=search.len() - n)
        .map(|l| {
            let sum = s1[l + n] - s1[l];
            let var = (s2[l + n] - s2[l]) - sum * sum / n as f64;
            if var <= 1e-9 || tn <= 1e-6 {
                return 0.;
            }
            let dot: f32 = t.iter().zip(&search[l..l + n]).map(|(a, b)| a * b).sum();
            dot / (tn * var.sqrt() as f32)
        })
        .collect()
}

#[derive(serde::Serialize, Debug, Clone)]
pub struct Evidence {
    pub offset: f64,
    pub at: f64,
    pub score: f32,
    pub ratio: f32,
    pub uncertainty: f64,
    pub confidence: &'static str,
}

/// Locate `template` (master audio starting at `master_start`) inside `region`
/// (POV audio starting at `pov_start`). Both are raw samples at RATE.
pub fn locate(
    template: &[f32],
    master_start: f64,
    region: &[f32],
    pov_start: f64,
) -> Res<Evidence> {
    let (t, r) = (onset(template, COARSE), onset(region, COARSE));
    let curve = ncc(&t, &r);
    let (best, score) = curve
        .iter()
        .copied()
        .enumerate()
        .max_by(|a, b| a.1.total_cmp(&b.1))
        .ok_or("Not enough overlapping audio")?;
    if score <= 0.05 {
        return Err("No usable audio match in this window".into());
    }
    let guard = (RATE as usize / COARSE) / 4; // 250 ms
    let second = curve
        .iter()
        .enumerate()
        .filter(|(i, _)| i.abs_diff(best) > guard)
        .map(|(_, v)| *v)
        .fold(0.01f32, f32::max);
    // Refine at 1 ms around the coarse peak.
    let per = COARSE / FINE;
    let (tf, rf) = (onset(template, FINE), onset(region, FINE));
    let lo = (best * per).saturating_sub(2 * per);
    let hi = ((best * per) + 2 * per + tf.len()).min(rf.len());
    let fine = if hi > lo + tf.len() {
        ncc(&tf, &rf[lo..hi])
    } else {
        vec![]
    };
    let (fbest, fscore) = fine
        .iter()
        .copied()
        .enumerate()
        .max_by(|a, b| a.1.total_cmp(&b.1))
        .unwrap_or((2 * per, score));
    let width = fine.iter().filter(|v| **v >= fscore - 0.02).count().max(1);
    let lag = (lo + fbest) as f64 * FINE as f64 / RATE as f64;
    let ratio = score / second;
    let uncertainty = (width as f64 * FINE as f64 / RATE as f64 / 2.).max(0.001);
    let confidence = if score >= 0.45 && ratio >= 1.6 {
        "high"
    } else if score >= 0.25 && ratio >= 1.25 {
        "medium"
    } else {
        "low"
    };
    Ok(Evidence {
        offset: pov_start + lag - master_start,
        at: master_start + template.len() as f64 / RATE as f64 / 2.,
        score,
        ratio,
        uncertainty,
        confidence,
    })
}

#[tauri::command]
pub async fn align_audio(
    app: AppHandle,
    main: std::path::PathBuf,
    pov: std::path::PathBuf,
    at: f64,
    guess: f64,
    search: f64,
    window: f64,
) -> Res<Evidence> {
    identity(&app, &main)?;
    identity(&app, &pov)?;
    let ok = |v: f64| v.is_finite() && v.abs() < 604800.;
    if !ok(at) || !ok(guess) || !(1. ..=600.).contains(&search) || !(4. ..=60.).contains(&window) {
        return Err("Invalid alignment window".into());
    }
    let dir = bin(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let ms = (at - window / 2.).max(0.);
        let template = decode(&dir, &main, ms, window)?;
        let ps = (ms + guess - search).max(0.);
        let region = decode(&dir, &pov, ps, window + 2. * search)?;
        if template.len() < RATE as usize * 3 || region.len() < template.len() {
            return Err("Not enough overlapping audio at this point".into());
        }
        locate(&template, ms, &region, ps)
    })
    .await
    .map_err(err)?
}

/// Days since 1970-01-01 for a proleptic Gregorian date.
fn days(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}
/// Parse "2026-12-01T19:03:22.5Z" style container timestamps (UTC only).
pub fn parse_utc(s: &str) -> Option<f64> {
    let s = s.trim();
    let (date, time) = s.split_once(['T', ' '])?;
    let time = time.strip_suffix('Z').unwrap_or(time);
    let mut d = date.split('-').map(|x| x.parse::<i64>());
    let (y, mo, da) = (d.next()?.ok()?, d.next()?.ok()?, d.next()?.ok()?);
    let mut t = time.split(':');
    let (h, mi) = (
        t.next()?.parse::<i64>().ok()?,
        t.next()?.parse::<i64>().ok()?,
    );
    let sec = t.next()?.parse::<f64>().ok()?;
    if !(1..=12).contains(&mo) || !(1..=31).contains(&da) || h > 23 || mi > 59 || sec >= 61. {
        return None;
    }
    Some((days(y, mo, da) * 86400 + h * 3600 + mi * 60) as f64 + sec)
}

#[derive(serde::Serialize)]
pub struct Clock {
    created: Option<f64>,
    modified: f64,
    duration: f64,
}
#[tauri::command]
pub async fn media_clock(app: AppHandle, path: std::path::PathBuf) -> Res<Clock> {
    identity(&app, &path)?;
    let dir = bin(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let out = command(&dir, "ffprobe")
            .args(["-v", "error", "-protocol_whitelist", "file"])
            .args(["-show_entries", "format=duration:format_tags=creation_time"])
            .args(["-of", "default=noprint_wrappers=1"])
            .arg(&path)
            .output()
            .map_err(err)?;
        let text = String::from_utf8_lossy(&out.stdout);
        let field = |k: &str| {
            text.lines()
                .find_map(|l| l.strip_prefix(k))
                .map(|v| v.trim().to_string())
        };
        let duration = field("duration=")
            .and_then(|v| v.parse::<f64>().ok())
            .filter(|d| d.is_finite() && *d > 0.)
            .ok_or("Duration unavailable")?;
        let modified = path
            .metadata()
            .and_then(|m| m.modified())
            .map_err(err)?
            .duration_since(UNIX_EPOCH)
            .map_err(err)?
            .as_secs_f64();
        Ok(Clock {
            created: field("TAG:creation_time=").and_then(|v| parse_utc(&v)),
            modified,
            duration,
        })
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    // Deterministic bursts of noise: sparse transients like gunfire or footsteps.
    fn bursts(seconds: f64, seed: u64) -> Vec<f32> {
        let n = (seconds * RATE as f64) as usize;
        let mut x = seed;
        let mut rnd = move || {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            (x % 10000) as f32 / 10000.
        };
        let mut out = vec![0f32; n];
        let mut i = 0;
        while i < n {
            i += (rnd() * 0.6 * RATE as f32) as usize + 400;
            let len = (rnd() * 1200.) as usize + 200;
            let amp = 0.2 + rnd() * 0.7;
            for s in out.iter_mut().take((i + len).min(n)).skip(i) {
                *s = (rnd() - 0.5) * amp;
            }
        }
        for s in out.iter_mut() {
            *s += (rnd() - 0.5) * 0.01;
        }
        out
    }
    fn resample(x: &[f32], factor: f64) -> Vec<f32> {
        (0..(x.len() as f64 / factor) as usize)
            .map(|i| x[((i as f64 * factor) as usize).min(x.len() - 1)])
            .collect()
    }
    #[test]
    fn audio_finds_known_offset_and_drift() {
        let world = bursts(200., 99);
        let r = RATE as f64;
        // POV started 37.250 s before the master, at half the volume.
        let pov: Vec<f32> = world.iter().map(|s| s * 0.5).collect();
        let master = &world[(37.25 * r) as usize..];
        let at = 40.;
        let t = &master[((at - 10.) * r) as usize..((at + 10.) * r) as usize];
        let ps = at - 10. + 30.;
        let region = &pov[(ps * r) as usize..((ps + 20. + 60.) * r) as usize];
        let e = locate(t, at - 10., region, ps).unwrap();
        assert!((e.offset - 37.25).abs() < 0.004, "{e:?}");
        assert_eq!(e.confidence, "high", "{e:?}");
        assert!(e.uncertainty < 0.02);
        // A clock running 500 ppm fast moves the measured offset over time.
        let fast = resample(&world, 1.0005);
        let m2 = &fast[(10. * r) as usize..];
        let measure = |at: f64| {
            let t = &m2[((at - 10.) * r) as usize..((at + 10.) * r) as usize];
            let ps = (at - 10. + 10.0 - 15.).max(0.);
            locate(
                t,
                at - 10.,
                &world[(ps * r) as usize..((ps + 50.) * r) as usize],
                ps,
            )
            .unwrap()
        };
        let (a, b) = (measure(20.), measure(150.));
        let drift = (b.offset - a.offset) / (b.at - a.at);
        assert!((drift - 0.0005).abs() < 0.00006, "{drift} {a:?} {b:?}");
    }
    #[test]
    fn encoded_recordings_align_through_ffmpeg() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("bin");
        let temp = tempfile::tempdir().unwrap();
        let raw = temp.path().join("world.raw");
        let world = bursts(70., 7);
        let bytes: Vec<u8> = world
            .iter()
            .flat_map(|s| ((s * 32767.) as i16).to_le_bytes())
            .collect();
        std::fs::write(&raw, bytes).unwrap();
        // The POV starts at 0 s of the world audio and the Main recording at 7.5 s.
        let encode = |start: &str, name: &str| {
            let out = temp.path().join(name);
            assert!(command(&dir, "ffmpeg")
                .args(["-v", "error", "-f", "s16le", "-ar", "8000", "-ac", "1", "-ss", start, "-i"])
                .arg(&raw)
                .args([
                    "-f",
                    "lavfi",
                    "-i",
                    "color=black:size=160x90:rate=30",
                    "-shortest"
                ])
                .args(["-c:v", "libx264", "-c:a", "aac", "-ar", "48000"])
                .arg(&out)
                .status()
                .unwrap()
                .success());
            out
        };
        let (main, pov) = (encode("7.5", "main.mp4"), encode("0", "pov.mp4"));
        let at = 25.;
        let template = decode(&dir, &main, at - 10., 20.).unwrap();
        let region = decode(&dir, &pov, at - 10. + 7.5 - 6., 32.).unwrap();
        let e = locate(&template, at - 10., &region, at - 10. + 7.5 - 6.).unwrap();
        assert!((e.offset - 7.5).abs() < 0.03, "{e:?}");
        assert_ne!(e.confidence, "low", "{e:?}");
    }
    #[test]
    fn silence_and_unrelated_audio_are_rejected_or_low() {
        let r = RATE as usize;
        let quiet = vec![0f32; 20 * r];
        assert!(locate(&quiet, 0., &bursts(60., 5), 0.).is_err());
        let e = locate(&bursts(20., 1), 0., &bursts(80., 2), 0.);
        assert!(e.map_or(true, |e| e.confidence != "high"));
    }
    #[test]
    fn parses_container_clock() {
        assert_eq!(parse_utc("1970-01-02T00:00:01.000000Z"), Some(86401.));
        assert_eq!(parse_utc("2026-12-18T16:45:00Z"), Some(1797612300.));
        assert_eq!(parse_utc("2024-02-29 12:00:00"), Some(1709208000.));
        assert!(parse_utc("2026-13-01T00:00:00Z").is_none());
        assert!(parse_utc("garbage").is_none());
    }
}
