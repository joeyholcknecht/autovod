import { spawn } from "node:child_process";
import { mkdir, readdir, link, unlink, stat } from "node:fs/promises";
import { join } from "node:path";
const home = process.env.AUTOVOD_WORKER_HOME || import.meta.dirname;
export const footage = join(home, "..", "footage");
const media = process.env.AUTOVOD_MEDIA || join(home, "..", "src-tauri", "bin");
const tool = join(home, "bin", "yt-dlp.exe");
export function videoId(input) {
  try {
    const u = new URL(input);
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password)
      return;
    if (u.port) return;
    if (["twitch.tv","www.twitch.tv","m.twitch.tv"].includes(u.hostname)) {
      const vod = u.pathname.match(/^\/videos\/([1-9]\d{0,19})\/?$/);
      return vod ? "twitch-vod-" + vod[1] : undefined;
    }
    let id;
    if (u.hostname === "youtu.be") id = u.pathname.slice(1);
    if (
      [
        "www.youtube.com",
        "youtube.com",
        "m.youtube.com",
        "music.youtube.com",
      ].includes(u.hostname)
    ) {
      if (u.pathname === "/watch") id = u.searchParams.get("v");
      else
        id = u.pathname.match(/^\/(?:live|shorts|embed)\/([\w-]{11})\/?$/)?.[1];
    }
    if (id && /^[\w-]{11}$/.test(id)) return id;
  } catch {}
}
function run(exe, args, onLine) {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "",
      err = "";
    p.on("error", reject);
    p.stderr
      .setEncoding("utf8")
      .on("data", (s) => (err = (err + s).slice(-2000)));
    p.stdout.setEncoding("utf8").on("data", (s) => {
      out += s;
      if (onLine) {
        const lines = out.split(/\r?\n/);
        out = lines.pop();
        lines.forEach(onLine);
      }
    });
    p.on("close", (code) => {
      if (code === 0) return resolve(out);
      if (/sign in|log in|login required|subscriber.only|subscribers.only|private video|use --cookies/i.test(err)) return reject(Error("Guest access unavailable. Private or restricted videos are unsupported."));
      if (err.includes("Requested format is not available"))
        return reject(Error("Requested quality unavailable. Try Best available for sources without 1080p60."));
      reject(
        Error(
          err.trim().split("\n").at(-1) || "Media tool failed (" + code + ")",
        ),
      );
    });
  });
}
export async function compatible(file, profile = "1080p60") {
  const meta = JSON.parse(
    await run(join(media, "ffprobe.exe"), [
      "-v",
      "error",
      "-protocol_whitelist",
      "file",
      "-show_entries",
      "stream=codec_type,codec_name,width,height,avg_frame_rate",
      "-of",
      "json",
      file,
    ]),
  );
  const v = meta.streams.find((s) => s.codec_type === "video"),
    a = meta.streams.find((s) => s.codec_type === "audio");
  if (!a || !v) throw Error("Missing audio or video.");
  const [n, d] = v.avg_frame_rate.split("/").map(Number);
  if (
    !(v.width > 0 && v.height > 0 && n / d > 0) ||
    (profile === "1080p60" && (v.width !== 1920 || v.height !== 1080 ||
      !(n/d >= 59.9 && n/d <= 60.1))) ||
    (profile === "720p" && v.height > 720)
  ) throw Error("Verification failed for " + profile + ".");
  return v.codec_name === "h264" && a.codec_name === "aac";
}
const quality = "[width=1920][height=1080][fps>=?59.9][fps<=?60.1]";
export const format =
  "bv" +
  quality +
  "[vcodec^=avc1]+ba[ext=m4a]/bv" +
  quality +
  "+ba/b" +
  quality;
export function guestSource(id) {
  if (/^twitch-vod-[1-9]\d{0,19}$/.test(id)) return "https://www.twitch.tv/videos/" + id.slice(11);
  if (/^[\w-]{11}$/.test(id)) return "https://www.youtube.com/watch?v=" + id;
  throw Error("Invalid video ID");
}
export const guestFlags = ["--ignore-config","--no-plugin-dirs","--no-cookies","--no-cookies-from-browser","--no-playlist"];
export async function download(
  id,
  report,
  { output = footage, state = join(home, "state"), fixture, profile="1080p60" } = {},
) {
  const url=guestSource(id);
  if (!["1080p60","best","720p"].includes(profile)) throw Error("Unknown quality");
  const limit=profile==="720p"?"[height<=720]":"";
  const selector=profile==="1080p60"?format:"bv"+limit+"+ba/b"+limit;
  await mkdir(output, { recursive: true });
  const suffix = " [" + id + "].mp4";
  const existing = (await readdir(output)).find((n) => n.endsWith(suffix));
  if (existing) {
    if (!(await compatible(join(output, existing),profile)))
      throw Error("Existing file has incompatible codecs. Check it manually.");
    report("Skipped", "Already verified · " + existing);
    return existing;
  }
  const folder = join(state, Buffer.from(profile==="1080p60"?id:id+"-"+profile).toString("hex"));
  await mkdir(folder, { recursive: true });
  report("Checking", "Checking available streams · " + profile);
  let title = id;
  const source = fixture
    ? ["--load-info-json", fixture]
    : [url];
  await run(
    tool,
    [
      ...guestFlags,
      "--no-js-runtimes",
      "--js-runtimes",
      "node",
      "--encoding",
      "utf-8",
      "--no-colors",
      "--newline",
      "--progress",
      "--progress-delta",
      "0.5",
      "--socket-timeout",
      "25",
      "--retries",
      "4",
      "--fragment-retries",
      "4",
      "--abort-on-unavailable-fragments",
      "--continue",
      "--no-overwrites",
      "--ffmpeg-location",
      media,
      "-f",
      selector,
      "--merge-output-format",
      "mkv",
      "--remux-video",
      "mkv",
      "-P",
      folder,
      "-o",
      "source.%(ext)s",
      "--print",
      "before_dl:TITLE:%(title)j",
      "--no-simulate",
      "--match-filters",
      "!is_live",
      "--progress-template",
      "download:GET:%(info.format_id)s  %(progress._percent_str)s  %(progress._speed_str)s  ETA %(progress._eta_str)s",
      ...source,
    ],
    (line) => {
      if (line.startsWith("TITLE:")) {
        try {
          title = JSON.parse(line.slice(6));
        } catch {}
        report("Starting", title);
      }
      if (line.startsWith("GET:")) report("Downloading", line.slice(4));
    },
  );
  const input = join(folder, "source.mkv"),
    temp = join(folder, "verified.mp4");
  if (!(await stat(input).catch(() => null)))
    throw Error("No completed VOD found. Check whether this stream is live.");
  report("Checking", "Verifying video and audio");
  const copy = await compatible(input,profile);
  const step = copy ? "Merging" : "Converting";
  report(step, copy ? "Copying original streams" : "Converting to H.264 / AAC");
  const codec = copy
    ? ["-c", "copy"]
    : [
        "-c:v",
        "libx264",
        "-threads",
        "4",
        "-preset",
        "veryfast",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
      ];
  await run(
    join(media, "ffmpeg.exe"),
    [
      "-nostdin",
      "-v",
      "error",
      "-y",
      "-protocol_whitelist",
      "file",
      "-i",
      input,
      "-map",
      "0:v:0",
      "-map",
      "0:a:0",
      ...codec,
      "-progress",
      "pipe:1",
      "-movflags",
      "+faststart",
      temp,
    ],
    (line) => {
      if (line.startsWith("out_time="))
        report(step, "Processed " + line.slice(9).split(".")[0]);
    },
  );
  if (!(await compatible(temp,profile))) throw Error("Final MP4 verification failed.");
  const name =
    String(title)
      .replace(/[\x00-\x1f<>:"/\\|?*]+/g, " - ")
      .slice(0, 105)
      .trim() || id;
  const filename = name + suffix;
  await link(temp, join(output, filename));
  await Promise.allSettled([unlink(temp), unlink(input)]);
  report("Saved", filename);
  return filename;
}
