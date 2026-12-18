#[path = "analysis/clock.rs"]
mod clock;
#[path = "analysis/glyphs.rs"]
mod glyphs;
#[path = "analysis/landmarks.rs"]
mod landmarks;
#[path = "analysis/objective.rs"]
mod objective;
#[path = "analysis/score.rs"]
mod score;
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct Reading {
    pub t: usize,
    pub left: u16,
    pub right: u16,
    pub map: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arena: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clock: Option<u8>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub contested: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pos_l: Vec<[u8; 2]>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pos_r: Vec<[u8; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub colors: Option<[u8; 4]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alive_l: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alive_r: Option<u8>,
}
use serde::{Deserialize, Serialize};
use std::{
    io::{ErrorKind, Read},
    path::Path,
    process::{Command, Stdio},
};

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct Segment {
    pub a: f64,
    pub b: f64,
    pub label: String,
    pub evidence: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub readings: Vec<Reading>,
    // Preserve hill evidence even if a score digit was unreadable.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub clocks: Vec<(usize, u8)>,
}
pub fn command(bin: &Path, name: &str) -> Command {
    let mut cmd = Command::new(bin.join(format!("{}{}", name, std::env::consts::EXE_SUFFIX)));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.stdin(Stdio::null());
    cmd
}
// Normalize the broadcast to a 1280px canvas. Keep the top HUD and a reduced minimap strip.
fn detect(p: &[u8]) -> u8 {
    let count = |x: usize, y: usize, w: usize, h: usize, lo: u8, hi: u8| {
        (y..y + h)
            .map(|r| {
                p[r * 2560 + x * 2..r * 2560 + (x + w) * 2]
                    .iter()
                    .step_by(2)
                    .filter(|&&v| v >= lo && v <= hi)
                    .count()
            })
            .sum::<usize>()
    };
    let roster = |x| count(x, 24, 180, 50, 0, 55) > 5400 && count(x, 25, 180, 38, 85, 255) > 60;
    let center = count(244, 10, 150, 41, 0, 55) > 4200 && count(268, 25, 103, 20, 135, 255) > 20;
    let cues = roster(26) as u8 + roster(433) as u8 + center as u8;
    if cues < 2 {
        return 0;
    }
    if cues < 3 {
        return 1;
    }
    // Attacking/defending footer, or centered mode text of differing widths.
    if count(247, 67, 145, 9, 0, 70) > 600
        && count(283, 67, 74, 9, 90, 255) > 35
        && count(283, 67, 74, 9, 90, 255) < 155
        && count(29, 76, 175, 8, 0, 76) > 1100
    {
        return 3;
    }
    if count(325, 35, 13, 14, 90, 255) < 12 && count(307, 55, 26, 10, 120, 255) > 14 {
        return 5;
    }
    if count(307, 55, 26, 10, 120, 255) > 14 && count(243, 54, 42, 10, 0, 80) > 320 {
        if count(287, 55, 11, 10, 120, 255) > 6 {
            4
        } else {
            5
        }
    } else {
        2
    }
}
fn ranges(mut data: Vec<u8>, duration: f64) -> Vec<Segment> {
    let original = data.clone();
    for (i, w) in original.windows(3).enumerate() {
        if w[0] == w[2] {
            data[i + 1] = w[0]
        }
    }
    // Pool mode votes across a continuous HUD run, including temporary banners.
    for run in data.split_mut(|v| *v < 2) {
        let mut votes = [0usize; 6];
        for v in run.iter() {
            votes[*v as usize] += 1;
        }
        let mode = if votes[3] * 4 > run.len() {
            3
        } else if votes[5] > votes[4] {
            5
        } else {
            4
        };
        run.fill(if votes[mode] >= 3 && votes[mode] * 5 >= run.len() {
            mode as u8
        } else {
            2
        });
    }
    let mut out: Vec<Segment> = vec![];
    for (i, c) in data.into_iter().enumerate() {
        let (label, evidence) = match c {
            0 => ("Broadcast", "Low · HUD absent or incomplete"),
            1 => ("Uncertain", "Low · partial HUD"),
            3 => ("Search & Destroy", "Medium · HUD and round footer"),
            4 => ("Hardpoint", "Medium · HUD and hill indicators"),
            5 => ("Hijack", "Medium · HUD and objective strip"),
            _ => ("Gameplay", "Medium · both rosters and score panel"),
        };
        let a = i as f64;
        if a >= duration {
            break;
        }
        let b = (a + 1.).min(duration);
        if let Some(last) = out.last_mut().filter(|s| s.label == label) {
            last.b = b
        } else {
            out.push(Segment {
                a,
                b,
                label: label.into(),
                evidence: evidence.into(),
                readings: vec![],
                clocks: vec![],
            })
        }
    }
    if let Some(last) = out.last_mut() {
        last.b = duration
    }
    out
}
#[allow(dead_code)]
pub fn hwaccels(bin: &Path) -> Vec<String> {
    let Ok(out) = command(bin, "ffmpeg")
        .args(["-v", "error", "-hwaccels"])
        .output()
    else {
        return vec![];
    };
    if !out.status.success() {
        return vec![];
    }
    parse_hwaccels(&String::from_utf8_lossy(&out.stdout))
}
#[allow(dead_code)]
fn parse_hwaccels(raw: &str) -> Vec<String> {
    raw.lines()
        .map(str::trim)
        .filter(|s| {
            matches!(
                *s,
                "cuda" | "qsv" | "d3d11va" | "amf" | "videotoolbox" | "vaapi"
            )
        })
        .map(str::to_string)
        .collect()
}
pub fn scan(
    bin: &Path,
    path: &Path,
    duration: f64,
    threads: u8,
    fast: bool,
    hwaccel: Option<&str>,
    mut progress: impl FnMut(usize) -> bool,
) -> Result<Vec<Segment>, String> {
    let hw = hwaccel.filter(|s| {
        matches!(
            *s,
            "cuda" | "qsv" | "d3d11va" | "amf" | "videotoolbox" | "vaapi"
        )
    });
    match scan_once(bin, path, duration, threads, fast, hw, &mut progress) {
        Ok(res) => Ok(res),
        Err(e) if hw.is_some() && e != "Analysis cancelled" => {
            scan_once(bin, path, duration, threads, fast, None, &mut progress)
        }
        Err(e) => Err(e),
    }
}
fn scan_once(
    bin: &Path,
    path: &Path,
    duration: f64,
    threads: u8,
    fast: bool,
    hwaccel: Option<&str>,
    progress: &mut impl FnMut(usize) -> bool,
) -> Result<Vec<Segment>, String> {
    let mut cmd = command(bin, "ffmpeg");
    if let Some(hw) = hwaccel {
        cmd.args(["-hwaccel", hw]);
    }
    if fast {
        cmd.args(["-skip_frame", "nokey"]);
    }
    let mut child = cmd
        .args([
            "-nostdin",
            "-protocol_whitelist",
            "file",
            "-v",
            "error",
            "-threads",
            &threads.clamp(1, 8).to_string(),
            "-i",
        ])
        .arg(path)
        .args([
            "-an",
            "-vf",
            // Round timestamps upward so slot t selects the last frame at or before t.
            "fps=1:start_time=0:round=up,scale=1280:720,format=yuv420p,split[h][m];[h]crop=1280:180:0:0[top];[m]crop=384:240:0:470,scale=192:120,pad=1280:120:0:0[map];[top][map]vstack",
            "-threads",
            "1",
            "-f",
            "rawvideo",
            "-",
        ])
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut pipe = child.stdout.take().unwrap();
    let mut frame = vec![0; 1280 * 300 * 3 / 2];
    let mut prev_map = vec![0u8; 192 * 120];
    let mut has_prev_map = false;
    let mut data = vec![];
    let mut readings = vec![];
    let mut clocks = vec![];
    let result = loop {
        if !progress(data.len()) {
            break Err("Analysis cancelled".to_string());
        }
        match pipe.read_exact(&mut frame) {
            Ok(()) => {
                let y_plane = &frame[..1280 * 300];
                let base = detect(y_plane);
                if let Some((mode, mut reading)) =
                    score::read(y_plane, data.len()).filter(|_| base >= 1)
                {
                    reading.arena = objective::map_name(&y_plane[1280 * 180..]).map(str::to_owned);
                    reading.clock = objective::countdown(y_plane);
                    if mode == 4 {
                        if reading.clock.is_none() {
                            reading.contested = objective::is_contested(y_plane);
                        } else {
                            reading.owner = objective::hill_owner(&frame).map(str::to_owned);
                        }
                    }
                    if reading.arena.is_some() {
                        let (pl, pr) = objective::minimap_positions(
                            &frame,
                            has_prev_map.then_some(&prev_map[..]),
                        );
                        reading.pos_l = pl;
                        reading.pos_r = pr;
                        for row in 0..120 {
                            let src = (180 + row) * 1280;
                            prev_map[row * 192..(row + 1) * 192]
                                .copy_from_slice(&frame[src..src + 192]);
                        }
                        has_prev_map = true;
                    } else {
                        has_prev_map = false;
                    }
                    reading.colors = objective::logo_colors(&frame);
                    let (al, ar) = objective::roster_alive(y_plane);
                    reading.alive_l = Some(al);
                    reading.alive_r = Some(ar);
                    readings.push(reading);
                    data.push(mode)
                } else {
                    if base >= 2 && objective::map_name(&y_plane[1280 * 180..]).is_some() {
                        if let Some(seconds) = objective::countdown(y_plane) {
                            clocks.push((data.len(), seconds));
                        }
                    }
                    data.push(base)
                }
            }
            Err(e) if e.kind() == ErrorKind::UnexpectedEof => break Ok(()),
            Err(e) => break Err(e.to_string()),
        }
    };

    if result.is_err() {
        let _ = child.kill();
    }
    drop(pipe);
    let status = child.wait().map_err(|e| e.to_string())?;
    result?;
    if !status.success()
        || data.is_empty()
        || (data.len() as f64 - duration).abs() > if fast { 8. } else { 2. }
    {
        return Err("Incomplete decode. Check video duration and codec.".into());
    }
    let mut result = ranges(data, duration);
    let mut index = 0;
    for reading in readings {
        while index + 1 < result.len() && reading.t as f64 >= result[index].b {
            index += 1
        }
        let segment = &mut result[index];
        if !matches!(segment.label.as_str(), "Uncertain" | "Broadcast") {
            segment.readings.push(reading)
        }
    }
    let mut pending = clocks.into_iter().peekable();
    for segment in &mut result {
        while pending.peek().is_some_and(|(t, _)| (*t as f64) < segment.b) {
            if let Some(sample) = pending.next() {
                segment.clocks.push(sample)
            }
        }
    }
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn transitions() {
        let r = ranges(vec![0, 0, 2, 2, 0, 2, 2, 0, 0], 9.3);
        assert_eq!(r.len(), 3);
        assert_eq!((r[1].a, r[1].b), (2., 7.));
        assert_eq!(r[2].b, 9.3);
    }
    #[test]
    fn blank_is_not_gameplay() {
        assert_eq!(detect(&[0; 1280 * 180]), 0)
    }
    #[test]
    fn parses_supported_hwaccels() {
        let out = "Hardware acceleration methods:\ncuda\nvaapi\nd3d11va\nunknown\n";
        assert_eq!(parse_hwaccels(out), vec!["cuda", "vaapi", "d3d11va"]);
    }
}
