import { test } from "node:test";
import assert from "node:assert/strict";
import { download, videoId, compatible } from "./engine.mjs";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, writeFile, readdir } from "node:fs/promises";
import { join } from "node:path";
const id = "abcdefghi01";
test("video links only", () => {
  for (const s of [
    "https://youtu.be/" + id + "?t=2",
    "https://www.youtube.com/watch?v=" + id + "&list=zzz",
    "https://youtube.com/live/" + id,
  ])
    assert.equal(videoId(s), id);
  for (const s of [
    "https://example.com/watch?v=" + id,
    "https://youtube.com/playlist?list=zzz",
    "--config-location",
    "https://youtube.com/watch?v=123",
  ])
    assert.equal(videoId(s), undefined);
});
test("quality gate, merge, duplicate and audio", async (t) => {
  const root = join(import.meta.dirname, "..", "work");
  await mkdir(root, { recursive: true });
  const tmp = await mkdtemp(join(root, "vod-check-"));
  const ff = join(import.meta.dirname, "..", "src-tauri", "bin", "ffmpeg.exe");
  const files = {};
  for (const [name, params] of Object.entries({
    "v.mp4": [
      "-i",
      "color=c=blue:s=1920x1080:r=60000/1001:d=1",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
    ],
    "a.m4a": ["-i", "sine=duration=1", "-c:a", "aac"],
  })) {
    const path = join(tmp, name);
    execFileSync(ff, ["-v", "error", "-f", "lavfi", ...params, path]);
    files["/" + name] = readFileSync(path);
  }
  const server = createServer((req, res) => {
    const data = files[req.url];
    if (!data) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, {
      "Content-Length": data.length,
      "Content-Type": "video/mp4",
    });
    res.end(data);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port;
  const opts = {
    output: join(tmp, "footage"),
    state: join(tmp, "state"),
    fixture: join(tmp, "fixture.json"),
  };
  const info = {
    id,
    title: "Test | VOD",
    extractor: "generic",
    extractor_key: "Generic",
    webpage_url: base + "/v.mp4",
    formats: [
      {
        format_id: "v",
        ext: "mp4",
        width: 1920,
        height: 1080,
        fps: 60,
        url: base + "/v.mp4",
        vcodec: "avc1.64002a",
        acodec: "none",
      },
      {
        format_id: "a",
        ext: "m4a",
        url: base + "/a.m4a",
        acodec: "mp4a.40.2",
        vcodec: "none",
      },
    ],
  };
  const states = [];
  const report = (s, d) => states.push(s);
  await writeFile(opts.fixture, JSON.stringify(info));
  await download(id, report, opts);
  assert.equal(states.at(-1), "Saved");
  const list = await readdir(opts.output);
  assert.equal(list.length, 1);
  assert.ok(await compatible(join(opts.output, list[0])));
  await download(id, report, opts);
  assert.equal(states.at(-1), "Skipped");
  info.formats[0].fps = 30;
  await writeFile(opts.fixture, JSON.stringify(info));
  await assert.rejects(download("abcdefghi02", report, opts), /1080p60/);
  assert.deepEqual(await readdir(opts.output), list);
  const twitch = await download("twitch-vod-1234", report, {...opts,profile:"best"});
  assert.ok(twitch.endsWith(" [twitch-vod-1234].mp4"));
  assert.equal(states.at(-1),"Saved");
});
import {guestFlags, guestSource} from "./engine.mjs";
test("guest requests strip extra parameters and reject accounts, channels and lookalikes",()=>{
  assert.equal(guestSource(videoId("https://www.twitch.tv/videos/1234567890?t=1h&token=private")), "https://www.twitch.tv/videos/1234567890");
  assert.equal(guestSource(videoId("https://youtu.be/twitch-1234")), "https://www.youtube.com/watch?v=twitch-1234");
  for(const url of ["https://u:p@twitch.tv/videos/12","https://twitch.tv/user","https://twitch.tv/videos/abc","https://twitch.tv.example.com/videos/12"]) assert.equal(videoId(url),undefined);
  assert.throws(()=>guestSource("../file"));
  for(const flag of ["--ignore-config","--no-cookies","--no-cookies-from-browser","--no-plugin-dirs"])assert.ok(guestFlags.includes(flag));
});
