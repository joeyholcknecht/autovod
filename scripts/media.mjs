import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
const bin = "src-tauri/bin";
mkdirSync(bin, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), "autovod-"));
function fetchVerified(url, hash) {
  const file = join(tmp, "archive.zip");
  execFileSync(
    "curl",
    ["-q", "--fail", "--location", "--retry", "3", "--output", file, url],
    { stdio: "inherit" },
  );
  const bytes = readFileSync(file);
  if (createHash("sha256").update(bytes).digest("hex") !== hash)
    throw Error("Media archive checksum mismatch");
  return bytes;
}
try {
  if (process.platform === "win32" && process.arch === "x64") {
    const spec = JSON.parse(readFileSync(new URL("./windows-media.json",import.meta.url),"utf8"));
    fetchVerified(spec.url,spec.sha256);
    execFileSync("tar", ["-xf", join(tmp, "archive.zip"), "-C", tmp]);
    const base = join(tmp, spec.folder);
    for (const n of ["ffmpeg.exe", "ffprobe.exe"])
      copyFileSync(join(base, "bin", n), join(bin, n));
    copyFileSync(join(base, "LICENSE"), join(bin, "FFmpeg-LICENSE.txt"));
  } else if (
    process.platform === "darwin" &&
    ["arm64", "x64"].includes(process.arch)
  ) {
    const arch = "darwin-" + process.arch;
    const hashes =
      process.arch === "arm64"
        ? [
            "8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa",
            "d986a8ec7b030899fe66a8a288ed809a3543338705a3ce178cfb85869c5d80be",
            "5995e6d7b7fdb371505351fce50b9d6fd4d051f69d3468ed4dd4cbfc14a5b916",
          ]
        : [
            "929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106",
            "d4da574d6e2e197bd259b47d69cf262df9e312af24ad960444f6d806d3d4c186",
            "07bfe0aa59feabb64665dde54683d4bcfa6901d1b9eb70219ee3d6ce5c5b51a2",
          ];
    for (const [i, name] of [
      "ffmpeg",
      "ffprobe",
      "FFmpeg-LICENSE.txt",
    ].entries()) {
      const key = i === 2 ? arch + ".LICENSE" : name + "-" + arch;
      const target = join(bin, name);
      writeFileSync(
        target,
        gunzipSync(
          fetchVerified(
            "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/" +
              key +
              ".gz",
            hashes[i],
          ),
        ),
      );
      if (i !== 2) chmodSync(target, 0o755);
    }
  } else
    throw Error(
      "Provide local FFmpeg and FFprobe in src-tauri/bin on this architecture",
    );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
