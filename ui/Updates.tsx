import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";

const preference = "autovod.updateChecks";
export function Updates({ blocked }: { blocked: boolean }) {
  const [version, setVersion] = useState("");
  const [automatic, setAutomatic] = useState(
    () => localStorage.getItem(preference) !== "off",
  );
  const [available, setAvailable] = useState("");
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("");
  const checking = useRef(false);
  const [installing, setInstalling] = useState(false);
  const supported = /Windows/.test(navigator.userAgent);
  async function check(manual = false) {
    if (checking.current) return;
    checking.current = true;
    if (manual) setStatus("Checking GitHub…");
    try {
      const next = await invoke<string | null>("check_release");
      setAvailable(next ?? "");
      if (next) setOpen(true);
      setStatus(next ? "" : manual ? "You have the latest release." : "");
    } catch {
      if (manual)
        setStatus("Could not reach the release feed. Try again later.");
    } finally {
      checking.current = false;
    }
  }
  useEffect(() => {
    if (supported) void getVersion().then(setVersion);
  }, [supported]);
  useEffect(() => {
    if (!supported || !automatic || installing) return;
    const first = setTimeout(() => void check(), 3500);
    const next = setInterval(() => void check(), 6 * 60 * 60 * 1000);
    return () => {
      clearTimeout(first);
      clearInterval(next);
    };
  }, [automatic, installing, supported]);
  async function install() {
    if (!available || blocked || installing) return;
    setInstalling(true);
    setStatus("Downloading and verifying…");
    try {
      await invoke("install_release", { version: available });
    } catch {
      setInstalling(false);
      setStatus(
        "Couldn’t install a verified update. Check again or use GitHub Releases.",
      );
    }
  }
  if (!supported) return null;
  return (
    <div className="updates">
      <button
        className={available ? "primary" : ""}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        {available ? "Update available" : "Updates"}
        {version && !available ? " · " + version : ""}
      </button>
      {open && (
        <aside aria-label="App updates">
          <b>
            {available
              ? "autovod " + available + " is available"
              : "autovod " + version}
          </b>
          {available && (
            <p>
              {blocked
                ? "Pause playback, leave live rooms and finish active work before updating."
                : "Save your work first. autovod will close, install the verified update and reopen."}
            </p>
          )}
          {status && <p role="status">{status}</p>}
          <label>
            <input
              type="checkbox"
              checked={automatic}
              disabled={installing}
              onChange={(e) => {
                setAutomatic(e.target.checked);
                localStorage.setItem(
                  preference,
                  e.target.checked ? "on" : "off",
                );
              }}
            />{" "}
            Automatically check GitHub for updates
          </label>
          <div className="bar">
            {available && (
              <button
                className="primary"
                onClick={install}
                disabled={blocked || installing}
              >
                Update now
              </button>
            )}
            <button disabled={installing} onClick={() => void check(true)}>
              Check now
            </button>
            <button disabled={installing} onClick={() => setOpen(false)}>
              {available ? "Later" : "Close"}
            </button>
          </div>
        </aside>
      )}
      {installing && (
        <div className="shade" role="alert">
          Verifying update · Leave autovod open
        </div>
      )}
    </div>
  );
}
