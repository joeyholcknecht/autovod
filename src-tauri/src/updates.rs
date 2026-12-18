use tauri::AppHandle;
#[cfg(windows)]
use tauri_plugin_updater::UpdaterExt;

#[cfg(windows)]
async fn available(app: &AppHandle) -> Result<Option<tauri_plugin_updater::Update>, String> {
    let updater = app
        .updater_builder()
        .timeout(std::time::Duration::from_secs(45))
        .build()
        .map_err(super::err)?;
    let update = updater.check().await.map_err(super::err)?;
    if let Some(u) = &update {
        let url = format!(
            "https://github.com/joeyholcknecht/autovod/releases/download/v{}/autovod-setup-x64.exe",
            u.version
        );
        if u.download_url.as_str() != url || u.signature.is_empty() {
            return Err("Unexpected update location or missing signature.".into());
        }
    }
    Ok(update)
}

#[tauri::command]
pub async fn check_release(app: AppHandle) -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        Ok(available(&app).await?.map(|u| u.version))
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Ok(None)
    }
}

#[tauri::command]
pub async fn install_release(app: AppHandle, version: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        // Recheck before installation. The webview cannot supply URLs, keys or binaries.
        let update = available(&app)
            .await?
            .filter(|u| u.version == version)
            .ok_or("Release changed. Check again.")?;
        update
            .download_and_install(|_, _| {}, || {})
            .await
            .map_err(super::err)
    }
    #[cfg(not(windows))]
    {
        let _ = (app, version);
        Err("Windows only".into())
    }
}
