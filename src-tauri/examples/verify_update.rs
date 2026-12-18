// Offline release preflight. Never starts an installer.
#[cfg(windows)]
fn main() {
    use tauri_plugin_updater::UpdaterExt;
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(tauri::generate_context!())
        .unwrap();
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../release");
    let mut manifest: serde_json::Value =
        serde_json::from_slice(&std::fs::read(dir.join("latest.json")).unwrap()).unwrap();
    assert_eq!(manifest["version"], env!("CARGO_PKG_VERSION"));
    assert!(app
        .updater()
        .unwrap()
        .restore_update(manifest.clone())
        .unwrap()
        .is_none());
    // Simulate the previous client, keeping the shipping signature verifier.
    let verifier = app
        .updater_builder()
        .version_comparator(|_, _| true)
        .build()
        .unwrap();
    let update = verifier.restore_update(manifest.clone()).unwrap().unwrap();
    let mut bytes = std::fs::read(dir.join("autovod-setup-x64.exe")).unwrap();
    update.verify(&bytes).expect("invalid installer signature");
    bytes[0] ^= 1;
    assert!(update.verify(&bytes).is_err());
    bytes[0] ^= 1;
    manifest["version"] = serde_json::json!("999.0.0");
    assert!(verifier
        .restore_update(manifest)
        .unwrap()
        .unwrap()
        .verify(&bytes)
        .is_err());
    println!("Verified signature and same-version suppression. Rejected modified installer and forged version.");
}

#[cfg(not(windows))]
fn main() {}
