const { spawn, execFileSync } = require("node:child_process");
const { chromium } = require("playwright-core");
const { resolve } = require("node:path");
const { mkdirSync } = require("node:fs");
const assert = require("node:assert/strict");
async function main() {
  mkdirSync("work", { recursive: true });
  const path = resolve("work", "desktop-test-" + Date.now() + ".mp4");
  execFileSync("src-tauri/bin/ffmpeg.exe", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=640x360:d=10",
    "-c:v",
    "libx264",
    path,
  ]);
  for (const first of [true, false, null]) {
    const port = 10000 + Math.floor(Math.random() * 35000);
    const app = spawn(process.env.AUTOVOD_TEST_EXE || "src-tauri/target/debug/autovod.exe", first === null ? [] : [path], {
      env: {
        ...process.env,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
          "--remote-debugging-port=" + port + " --disable-gpu --no-first-run",
        WEBVIEW2_USER_DATA_FOLDER: resolve(require("node:os").tmpdir(), require("node:path").basename(path)+".webview"),
      },
      stdio: "inherit",
    });
    try {
      let browser, lastError;
      for (let attempt = 0; attempt < 80 && !browser; attempt++) {
        await new Promise((r) => setTimeout(r, 500));
        if (app.exitCode !== null) throw Error("Desktop exited before WebView2 started: " + app.exitCode);
        browser = await chromium.connectOverCDP("http://127.0.0.1:" + port,{timeout:3000}).catch(e=>{lastError=e.message;return null});
      }
      if(!browser && process.env.GITHUB_ACTIONS){
        execFileSync("powershell.exe",["-NoProfile","-Command",
          "Get-Process autovod,msedgewebview2 -ErrorAction SilentlyContinue | Format-Table Id,ProcessName,MainWindowTitle,Responding; Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | Where-Object ParentProcessId -eq "+app.pid+" | Select-Object -ExpandProperty CommandLine; exit 0"
        ],{stdio:'inherit'});
      }
      assert.ok(browser, "WebView2 did not start: " + lastError);
      const context = browser.contexts()[0];
      const p = context.pages()[0] ?? await context.waitForEvent("page",{timeout:30000});
      p.setDefaultTimeout(10000);
      if (first === null) {
        await p.getByText("Coaching",{exact:true}).click();
        await p.getByLabel("Coaching team").selectOption("Fixture "+path.slice(-17));
        await p.locator(".dash-metrics button").filter({hasText:"Holds"}).click();
        await p.locator(".quality").getByText(/Detection confidence/).waitFor();
        const check=p.locator(".check-actions").first().getByText("Correct",{exact:true});
        await check.click();
        await p.getByText(/Manual agreement · 100%/).waitFor();
        await check.click();
        await p.locator(".dash-evidence button").first().click();
        await p.waitForFunction(()=>Math.abs(document.querySelector("video")?.currentTime-5)<0.1);
        await browser.close();
        continue;
      }
      await p.locator("video").waitFor();
      await p.waitForFunction(
        () => document.querySelector("video").readyState >= 2,
      );
      if (first) {
        await p.locator("video").evaluate(async (v) => {
          v.muted = true;
          v.currentTime = 3;
          await v.play();
        });
        await p.waitForTimeout(550);
        assert.ok(
          await p.locator("video").evaluate((v) => {
            v.pause();
            return v.currentTime > 3;
          }),
        );
        const video = p.locator("video");
        await video.evaluate(v => {
          v.dataset.changes = "";
          for (const event of ["play", "pause"])
            v.addEventListener(event, () => { v.dataset.changes += event + ","; });
        });
        for (const target of [video, p.locator(".nle-scrubber input")]) {
          await target.focus();
          await p.keyboard.press("Space");
          await p.waitForTimeout(200);
          assert.equal(await video.evaluate(v => v.paused), false);
          await p.keyboard.down("Space");
          await p.keyboard.down("Space");
          await p.keyboard.up("Space");
          await p.waitForTimeout(200);
          assert.equal(await video.evaluate(v => v.paused), true);
        }
        assert.equal(await video.getAttribute("data-changes"), "play,pause,play,pause,");
        await p.getByText("Download VOD",{exact:true}).click();
        const panel=p.getByRole("dialog",{name:"Download VODs"});
        await panel.getByLabel("Video links").fill([
          "https://www.twitch.tv/videos/1234?t=30",
          "https://twitch.tv/videos/1234",
          "https://youtu.be/abcdefghijk",
          "https://example.org/videos/1234"
        ].join("\n"));
        await panel.getByText("2 ready · 1 duplicate · 1 invalid").waitFor();
        await panel.getByText("Close",{exact:true}).click();
        await p.getByLabel("Player tracking",{exact:true}).check();
        await p.evaluate(()=>{
          const observer=new MutationObserver(()=>{
            if (document.querySelector(".scan-progress progress")) {
              document.body.dataset.sawProgress="yes";
              observer.disconnect();
            }
          });
          observer.observe(document.body,{childList:true,subtree:true});
        });
        await p.getByText("Analyze HUD").click();
        await p.getByText("Rescan", { exact: true }).waitFor();
        assert.equal(await p.locator("body").getAttribute("data-saw-progress"),"yes");
        await p.getByText("Maps",{exact:true}).click();
        const atlas=p.getByRole("dialog",{name:"Tactical maps"});
        await atlas.getByText("Draw",{exact:true}).click();
        const canvas=atlas.locator("canvas"), rect=await canvas.boundingBox();
        const stroke=async y=>{
          await p.mouse.move(rect.x+60,rect.y+y);
          await p.mouse.down();
          await p.mouse.move(rect.x+175,rect.y+y,{steps:8});
          await p.mouse.up();
        };
        const ink=y=>canvas.evaluate((c,y)=>c.getContext("2d").getImageData(120,y,1,1).data[3],y);
        await stroke(100);await stroke(135);
        await p.waitForTimeout(100);
        assert.ok(await ink(135));
        await p.keyboard.press("Control+z");
        await p.waitForTimeout(100);
        assert.ok(await ink(100));assert.equal(await ink(135),0);
        await atlas.getByText("Save map drawing").click();
        await atlas.getByText("Hide ink").waitFor();
        await atlas.getByText("Close").click();
        await p.getByText("O · Create clip").click();
        await p.getByLabel("Label", { exact: true }).fill("Review point");
        await p.getByText("Save", { exact: true }).click();
      } else await p.getByText("Reel · 1", { exact: true }).click();
      await p.getByText("Review point", { exact: true }).waitFor();
      if (!first) {
        await p.getByText("Maps",{exact:true}).click();
        const atlas=p.getByRole("dialog",{name:"Tactical maps"});
        await atlas.getByText("Hide ink").waitFor();
        await atlas.getByText("Draw",{exact:true}).click();
        await p.keyboard.press("Control+z");
        await p.waitForTimeout(100);
        assert.ok(await atlas.getByText("Undo",{exact:true}).isDisabled());
        await atlas.getByText("Cancel",{exact:true}).click();
        await atlas.getByText("Close").click();
        await p.getByText("Edit", { exact: true }).click();
        // Keep this generated review isolated from real recordings.
        await p.getByText("Remove", { exact: true }).click();
        await p.getByText("Reel · 0", { exact: true }).waitFor();
        // Synthetic chapter with uneven intervals and a nonzero start.
        await p.evaluate(async path => {
          const api = window.__TAURI_INTERNALS__;
          const [id] = await api.invoke("inspect",{path});
          const readings = Array.from({length:9},(_,i)=>({t:i+1,left:Math.min(3,i),right:Math.max(0,i-3),map:1}));
          const hills = [1,2,3,7].map((t,i)=>({t,point:i+1,votes:3}));
          const data = {seriesTeams:{a:"Fixture "+path.slice(-17),b:"Gold"},ranges:[{a:1,b:10,label:"Hardpoint",readings}],clips:[],edits:{1:{hills}}};
          await api.invoke("persist",{id,data});
        },path);
        await p.reload();
        const hill = p.locator(".nle-subcell").filter({hasText:"P4"});
        await hill.click();
        await p.locator('.nle-subcell[aria-current="time"]').waitFor();
        assert.equal(await hill.getAttribute("aria-current"),"time");
        const line = await p.locator(".nle-playhead").boundingBox();
        const thumb = await p.locator(".nle-thumb").boundingBox();
        assert.ok(Math.abs((await hill.boundingBox()).x-line.x)<1);
        assert.ok(Math.abs(thumb.x+thumb.width/2-line.x)<1);
        await p.getByText(/Suggested highlights · 1/).click();
        await p.getByText("Trim",{exact:true}).click();
        await p.getByText(/Export 1080 × 1920 · Blurred fit/).waitFor();
        await p.getByTitle("Switch Fit / Fill").click();
        await p.getByText(/Export 1080 × 1920 · Fill crop/).waitFor();
        await p.getByLabel(/Crop position/).fill("65");
        await p.getByText("Save",{exact:true}).click();
        await p.getByText("Reel · 1",{exact:true}).waitFor();
        await p.getByLabel("Reel export layout").selectOption("fit");
        await p.getByText(/Player tracking ·/).click();
        await p.getByText("Track all 8 slots").click();
        await p.getByLabel("Tracked player").selectOption("8");
        await p.getByLabel("Trail duration").selectOption("20");
        await p.reload();
        await p.getByText(/Player tracking · Trails/).waitFor();
      }
      await browser.close();
    } finally {
      if(app.exitCode===null && app.signalCode===null){
        const exited=new Promise(resolve=>app.once("exit",resolve));
        app.kill();
        await exited;
      }
    }
  }
  console.log(
    "Desktop playback, analysis, clip creation, reload and removal passed",
  );
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
