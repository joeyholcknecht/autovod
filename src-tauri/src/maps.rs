use crate::{err, to_base64, Res};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

const ARENAS: &[&str] = &[
    "Coal",
    "Lithium",
    "Lotus",
    "Mumbai",
    "Munition",
    "Reactor U92",
    "Rooftops",
    "Sentry",
    "Silkworm",
];
const LAYERS: &[&str] = &[
    "Base",
    "Callouts",
    "HP_Full",
    "HP_1",
    "HP_2",
    "HP_3",
    "HP_4",
    "HP_5",
    "HP_6",
    "SND_Full",
    "SND_A",
    "SND_B",
    "Hijack_Full",
    "Hijack_1",
    "Hijack_2",
    "Hijack_3",
];
fn relative(arena: &str, layer: &str) -> PathBuf {
    Path::new(arena).join(format!("{}_{layer}.webp", arena.replace(' ', "")))
}
fn root(app: &AppHandle) -> Res<PathBuf> {
    Ok(app.path().app_data_dir().map_err(err)?.join("maps/MW4"))
}
fn webp(file: &Path) -> Res<Vec<u8>> {
    let mut bytes = Vec::new();
    fs::File::open(file)
        .map_err(err)?
        .take(8_000_001)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    if bytes.len() < 30
        || bytes.len() > 8_000_000
        || &bytes[..4] != b"RIFF"
        || &bytes[8..12] != b"WEBP"
    {
        return Err("Invalid WebP layer".into());
    }
    Ok(bytes)
}
#[tauri::command]
pub fn map_layer(app: AppHandle, arena: String, layer: String) -> Res<String> {
    if !ARENAS.contains(&arena.as_str()) || !LAYERS.contains(&layer.as_str()) {
        return Err("Unsupported map layer".into());
    }
    let bytes = webp(&root(&app)?.join(relative(&arena, &layer)))?;
    Ok(format!("data:image/webp;base64,{}", to_base64(&bytes)))
}

// Only known filenames are admitted. Do not traverse arbitrary directory trees.
fn install(source: &Path, dest: &Path) -> Res<(usize, usize, usize)> {
    let mut added = 0;
    let mut kept = 0;
    let mut invalid = 0;
    let folder = source.canonicalize().map_err(err)?;
    for &arena in ARENAS {
        for &layer in LAYERS {
            let rel = relative(arena, layer);
            let Some(file) = [
                folder.join(&rel),
                folder.join("MW4").join(&rel),
                folder.join(rel.file_name().unwrap()),
            ]
            .into_iter()
            .find(|file| file.is_file()) else {
                continue;
            };
            let file = file.canonicalize().map_err(err)?;
            if !file.starts_with(&folder) {
                invalid += 1;
                continue;
            }
            let output = dest.join(&rel);
            if output.exists() {
                kept += 1;
                continue;
            }
            let Ok(data) = webp(&file) else {
                invalid += 1;
                continue;
            };
            let dir = output.parent().unwrap();
            fs::create_dir_all(dir).map_err(err)?;
            let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
            tmp.write_all(&data).map_err(err)?;
            tmp.persist_noclobber(output).map_err(err)?;
            added += 1;
        }
    }
    Ok((added, kept, invalid))
}
#[tauri::command]
pub async fn import_maps(app: AppHandle) -> Res<Option<(usize, usize, usize)>> {
    let dest = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = app
            .dialog()
            .file()
            .set_title("Choose an extracted MW4 map folder")
            .blocking_pick_folder()
        else {
            return Ok(None);
        };
        install(&folder.into_path().map_err(err)?, &dest).map(Some)
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn imports_known_layers_only_and_preserves_edits() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("MW4/Lotus");
        let dest = temp.path().join("installed");
        fs::create_dir_all(&dir).unwrap();
        let mut data = vec![0; 32];
        data[..4].copy_from_slice(b"RIFF");
        data[8..12].copy_from_slice(b"WEBP");
        fs::write(dir.join("Lotus_Base.webp"), data).unwrap();
        fs::write(dir.join("Lotus_HP_1.webp"), "bad").unwrap();
        fs::write(dir.join("other.txt"), "private").unwrap();
        assert_eq!(install(temp.path(), &dest).unwrap(), (1, 0, 1));
        let target = dest.join("Lotus/Lotus_Base.webp");
        fs::write(&target, "custom").unwrap();
        assert_eq!(install(&dir, &dest).unwrap(), (0, 1, 1));
        assert_eq!(fs::read(&target).unwrap(), b"custom");
        assert!(!dest.join("Lotus/other.txt").exists());
    }
}
