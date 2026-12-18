import { createInterface } from "node:readline";
import { download, videoId } from "./engine.mjs";
const input = createInterface({ input: process.stdin });
let started = false,
  paused = false,
  stop = false,
  wake;
function send(row, status, detail) {
  console.log(JSON.stringify({ row, status, detail }));
}
input.on("line", async (line) => {
  if (line === "stop") {
    stop = true;
    paused = false;
    wake?.();
    return;
  }
  if (line === "pause") {
    paused = true;
    return;
  }
  if (line === "resume") {
    paused = false;
    wake?.();
    return;
  }
  if (started) return;
  started = true;
  const seen = new Set(),
    jobs = [];
  for (const [i, link] of JSON.parse(line).entries()) {
    const id = videoId(link);
    if (!id) send(i, "Invalid", "Paste a YouTube or Twitch VOD link, one per line.");
    else if (seen.has(id)) send(i, "Skipped", "Duplicate link");
    else {
      seen.add(id);
      jobs.push([i, id]);
    }
  }
  for (const [i, id] of jobs) {
    if (paused) await new Promise((r) => (wake = r));
    if (stop) break;
    try {
      await download(id, (s, d) => send(i, s, d));
    } catch (error) {
      send(i, "Failed", error.message);
    }
  }
  input.close();
  process.stdin.unref();
});
input.on("close", () => {
  if (paused) process.exit(0);
});
