import { mkdirSync, copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve, join } from "node:path";

if (process.platform !== "win32" || process.arch !== "x64")
  throw Error("Portable packaging requires Windows x64");
// Rust panic messages can otherwise include the developer's home directory.
const home = process.env.USERPROFILE;
if (!home) throw Error("USERPROFILE is required");
const flags = process.env.CARGO_ENCODED_RUSTFLAGS?.split("\x1f") ??
  (process.env.RUSTFLAGS || "").split(/\s+/).filter(Boolean);
flags.push("--remap-path-prefix=" + home + "=/build");
execFileSync(process.execPath, [resolve("node_modules/@tauri-apps/cli/tauri.js"),"build","--no-bundle"], {
  stdio:"inherit",
  env:{...process.env, CARGO_ENCODED_RUSTFLAGS:flags.join("\x1f")},
});
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
mkdirSync("release", { recursive: true });
const root = mkdtempSync(resolve("release", "stage-"));
mkdirSync(join(root, "downloader"));
for (const [source, dest] of [
  ["src-tauri/target/release/autovod.exe", "autovod.exe"],
  ["scripts/Setup.cmd", "Setup.cmd"],
  ["scripts/Setup.ps1", "Setup.ps1"],
  ["scripts/windows-media.json", "windows-media.json"],
  ["downloader/Update.ps1", "downloader/Update.ps1"],
  ["LICENSE", "LICENSE"],
  ["SIGNING.md", "SIGNING.md"],
  ["README.md", "README.md"],
  ["GUIDE.md", "GUIDE.md"],
  ["ROADMAP.md", "ROADMAP.md"],
  ["downloader/README.md", "downloader/README.md"],
  ["THIRD_PARTY.md", "THIRD_PARTY.md"],
]) copyFileSync(source, join(root, dest));
execFileSync(process.execPath,["scripts/notices.mjs", join(root,"NOTICES.txt")],{stdio:"inherit"});
if (process.env.AUTOVOD_SIGN_CERT) {
  execFileSync("powershell.exe",["-NoProfile","-File","scripts/Sign.ps1","-File",join(root,"autovod.exe")],{stdio:"inherit"});
} else console.log("Unsigned Windows preview");
const file = "autovod-" + version + "-windows-x64.zip";
const zip = resolve("release", file);
execFileSync("tar.exe", ["-a","-cf",zip,"-C",root,"."], { stdio:"inherit" });
const sha = createHash("sha256").update(readFileSync(zip)).digest("hex");
writeFileSync(zip + ".sha256", sha + "  " + file + "\n");
console.log(zip, sha);
