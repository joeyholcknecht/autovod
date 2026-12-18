<p align="center">
  <img src="ui/public/mark.svg" width="76" alt="">
</p>
<h1 align="center">autovod</h1>
<p align="center"><strong>A local-first film room for competitive Call of Duty</strong></p>
<p align="center">Windows x64 &nbsp; · &nbsp; Desktop preview 0.14.0 &nbsp; · &nbsp; Rust + Tauri 2 &nbsp; · &nbsp; React + TypeScript</p>
<p align="center">
  <a href="https://github.com/joeyholcknecht/autovod/releases/latest/download/autovod-setup-x64.exe"><strong>Download for Windows x64 (.exe)</strong></a> &nbsp; · &nbsp;
  <a href="https://github.com/joeyholcknecht/autovod/raw/refs/heads/main/docs/media/autovod.mp4"><strong>▶ 32-second walkthrough</strong></a> &nbsp; · &nbsp;
  <a href="#live-sync">Live Sync demo</a> &nbsp; · &nbsp;
  <a href="#run-the-windows-preview">Get started</a> &nbsp; · &nbsp;
  <a href="GUIDE.md">Review guide</a>
</p>

A coach wants to see how a team entered the fourth Hardpoint hill. Finding that play in a 42-minute broadcast usually means scrubbing through rounds, replays and breaks. **autovod** reads the on-screen scoreboard and minimap, builds a clickable timeline and takes the coach straight to the play.

[![The autovod film room showing FaZe Vegas versus M80 Boston on Munition, with P4 selected on the series timeline](docs/media/film-room.png)](https://github.com/joeyholcknecht/autovod/raw/refs/heads/main/docs/media/autovod.mp4)

**Inside the [1080p walkthrough](https://github.com/joeyholcknecht/autovod/raw/refs/heads/main/docs/media/autovod.mp4)** &nbsp; 00:00 Film room &nbsp; · &nbsp; 00:07 Tactical map &nbsp; · &nbsp; 00:14 Live Sync &nbsp; · &nbsp; 00:24 Portrait editor

## Live Sync

**New in v0.13** · Join a review without the recording: stream it from the organizer, or download it in full quality while you watch. Send a teammate your POV recording through the room, with consent on both ends and SHA-256 checks on every chunk. Line up POVs from game audio or recording clocks, see how certain the match is and correct drift. [Join without the recording](GUIDE.md#join-without-the-recording) · [Share recordings](GUIDE.md#recording-transfers) · [Align POVs](GUIDE.md#align-povs) · [Release roadmap and handoff](ROADMAP.md)

v0.12 added named team workspaces and rosters. Several teammates can connect and everyone gets playback controls. No account is required. [Set up a team room](GUIDE.md#team-workspaces)

In this v0.11 recording, the host pauses at the doorway and circles the angle. Watch the viewer on the right receive the same drawing. This capture uses two running instances of autovod on one Windows PC, connected over a WebRTC data channel.

[![Host and viewer playing the same sequence, pausing together, then displaying the same green circle around the doorway](docs/media/live-sync.gif)](https://github.com/joeyholcknecht/autovod/raw/refs/heads/main/docs/media/live-sync.mp4)

[Open the Live Sync video in 1080p](https://github.com/joeyholcknecht/autovod/raw/refs/heads/main/docs/media/live-sync.mp4) · [View the WebRTC implementation](ui/sync.mts)

Under **Teams · Live sync**, choose **Create a review** or **Join a review**. Each person opens the same recording locally, or a teammate without it streams or downloads it from the organizer. Choose **Internet · one code** for remote teammates or **Trusted LAN · one code** on a private network. Send a fresh three-minute invite privately to each teammate. Their app replies automatically. Older builds can use **Manual · two codes**. The organizer relays playback, new notes and video drawings over WebRTC. Everyone can pause, play, seek and draw during playback, including stream viewers. The organizer must stay connected. Rooms have eight slots, including the organizer. Three local instances have been tested. Recordings stay on each device unless someone turns on **recording transfers** and sends one. Rooms with v0.12 devices keep working for playback, notes and drawings.

For **multi-POV review**, use **+ POV** to compare up to four local video angles in one window. **Sync** on a POV matches game audio against the main video, reads recording timestamps, or takes a manual offset, and can correct clock drift. Alignments are saved with the review.

## From review to a coaching clip

| Track the rotation | Share the play |
| --- | --- |
| [![Lotus Search and Destroy replay with numbered player trails and the bomb carrier highlighted in gold](docs/media/tactical-map.png)](docs/media/tactical-map.png) | [![Clip editor showing the original frame and a vertical crop of the P4 entry](docs/media/clip-editor.png)](docs/media/clip-editor.png) |
| Follow estimated player positions on Lotus. The gold ring marks the likely bomb carrier. Filter by player, inspect heatmaps or draw a route. | Trim a suggested highlight, add a coaching note and preview a 9:16 crop. Export a 1080 × 1920 MP4 or build a captioned reel. |

The coaching dashboard compares sessions across Hardpoint, Search & Destroy and Hijack. Review points per hill, early rotations, trade opportunities and estimated spawn control, then export a brief or CSV for the next practice.

<sub>Recorded in the Windows app using [FaZe Vegas vs M80 Boston, Kickoff Classic, Winners Round 2](https://www.youtube.com/watch?v=TFQfoGqT0pI). The silent demos show short broadcast excerpts and an optional TacMaps layer. Full recordings and map packs are excluded.</sub>

## How it works

| Stage | Implementation |
| --- | --- |
| Decode | [Rust and FFmpeg](src-tauri/src/analysis.rs) sample the broadcast once per second during a standard scan and crop the HUD and minimap for analysis. |
| Reconstruct | [Score](src-tauri/src/analysis/score.rs) and [clock](src-tauri/src/analysis/clock.rs) readings feed a [series timeline](ui/Timeline.tsx). Reviewers can correct map assignments and timing. |
| Analyze | TypeScript modules calculate [hill outcomes](ui/hardpoint.mts), [rotations](ui/rotations.mts) and [coaching comparisons](ui/coaching.mts). The [tactical board](ui/MapBoard.tsx) follows playback. |
| Persist | The [Tauri backend](src-tauri/src/main.rs) stores reviews in SQLite and reads video from its original path. Core review works offline without an account. |

> **Reading confidence.** The percentage describes how much supporting evidence the scan found. It is not a measured accuracy rate. Replays, cropped HUDs and overlapping markers can obscure players or scores. Verify close calls against the video.

## Run the Windows preview

**[Download the Windows installer](https://github.com/joeyholcknecht/autovod/releases/latest/download/autovod-setup-x64.exe)** and run **autovod-setup-x64.exe**. On first install, setup installs for your account, downloads and verifies about 120 MB of FFmpeg tools, and adds autovod to the Start menu. No compilation is required. You need an internet connection during setup and [Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) for playback. This preview is unsigned, so Windows may show an unknown publisher warning. The [release page](https://github.com/joeyholcknecht/autovod/releases/latest) includes the SHA-256 checksum.

**Updates** · If you have 0.13.0, close the app and run the new installer once. Windows 0.14.0 checks GitHub on launch and every six hours while open. Choose **Update now** to verify, install and restart. Use **Updates** in the footer to check manually or turn off automatic checks. Setup reuses verified media tools.

**Portable ZIP** · If you have the Windows x64 portable build, extract the entire ZIP into a writable folder. Verify its SHA-256 against the companion checksum. Run **Setup.cmd** once to fetch and verify FFmpeg and FFprobe. Then launch **autovod.exe** directly. The preview is unsigned. If Windows blocks a script, review it before allowing it under your local policy. The portable build requires WebView2. GitHub's automatic source archives contain source code only.

**From source** · Use Windows x64 with Node.js 24, npm, stable Rust (MSVC), Visual Studio Build Tools with Desktop development with C++, a Windows SDK, WebView2, curl and tar. In PowerShell, from the project root, run

~~~powershell
$env:Path = "$HOME\.cargo\bin;" + $env:Path
npm.cmd ci
npm.cmd run media
npm.cmd run desktop
~~~

The first build can take several minutes. The media step downloads a checksum-pinned archive. For subsequent launches, Start-Desktop.cmd reuses an existing debug build. Run npm.cmd run desktop again after code changes.

## Review your first recording

1. Choose **Import video** and open an H.264/AAC MP4. Use your own full-length match recording.
2. Choose **Analyze HUD**. Enable **Player tracking** for saved player heatmaps. Standard scans give better timing than Quick scan.
3. Open **Series** and click a map, hill or round. Use **Space** to pause and **[** or **]** to switch hills. Use **Edit map** to correct a detection.
4. Choose **Maps → Draw**. Undo with **Ctrl+Z** and save the overlay with the review.
5. Press **I** to mark the beginning of a play, then **O** to trim it. Save to your reel or export to a new MP4.

<details>
<summary><strong>Optional features, storage and privacy</strong></summary>


- **Guest downloads** require Node.js 24 and yt-dlp on Windows. Run the included downloader/Update.ps1 in PowerShell from a source checkout or portable folder. For a separately installed desktop build use the same script with -ForInstalledApp. Only download public recordings you are permitted to save. Restricted videos and live streams are unsupported. No browser cookies or sign-in are used.
- **Map artwork** is optional and installed separately. Extract your authorized layer pack, then choose **Maps → Import maps** and select the MW4 folder. Existing layers are preserved. Files are stored under %APPDATA%\app.autovod.desktop\maps\MW4. For example, Lotus\Lotus_Base.webp is the Lotus base layer. Without matching artwork the board can use a broadcast reference frame.
- **Storage** lives in %APPDATA%\app.autovod.desktop\review.sqlite on Windows. Back up the database with autovod closed. Keep original recordings at their existing paths. Rescans can replace manual timeline and score edits after confirmation.
- **Live sync** uses WebRTC and a Google STUN server. Internet invites exchange encrypted signaling messages via the [EMQX public test broker](https://www.emqx.com/en/mqtt/public-mqtt5-broker). It can see network metadata. There is no TURN relay, so restrictive networks can prevent direct connections. Share session invitations only with trusted peers. **Recording transfers** are off until each device opts in. A recipient sees the file name, size and sender, then chooses a folder. Local folder paths are never sent. The organizer relays chunks between members without saving them. Partial downloads are kept in the chosen folder as a file named .(checksum).autovod-part so a dropped transfer can resume. Use **Discard partial** to remove one. **AI Coach** can use local Ollama or send a text prompt and review summary to a provider you select. Cloud calls require your own key and may cost money.
- See the [review guide](GUIDE.md), [downloader setup](downloader/README.md) and [third-party notes](THIRD_PARTY.md).

</details>

## Development

The React and TypeScript frontend lives in ui/. The Rust and Tauri 2 backend in src-tauri/ handles media processing, analysis, SQLite and export. The optional downloader shares a Node worker with the Windows utility.

After installing dependencies and media tools, run the following in PowerShell. Close the running debug app before the locked build.

~~~powershell
npm.cmd test
npm.cmd run build
Push-Location src-tauri
cargo fmt --check
cargo check --locked
cargo test --locked
cargo clippy --locked --all-targets -- -D warnings
cargo build --locked
Pop-Location
node tests/desktop.cjs
~~~

Run `node tests/rooms.cjs` after the debug build for the Windows three-peer integration test. Use `--internet` to exercise live encrypted signaling through EMQX with synthetic media. On a trusted private LAN, add `--lan` to exercise one-code signaling, live video and switching to a local copy. `node tests/transfer-rtc.cjs` runs the room and transfer code over real WebRTC data channels between four browser profiles (Edge on Windows, or set CHROME to a Chrome executable). The Windows desktop smoke test uses generated footage and creates a test review in the current profile. With yt-dlp installed in downloader/bin, run node --test downloader/test.mjs for loopback media tests. Run npm.cmd run portable to create the Windows ZIP and checksum under release/. To build the download-on-install preview, run `./scripts/windows-installer.ps1` after the portable build with NSIS 3 installed. The separate Tauri installer that bundles FFmpeg remains internal. See THIRD_PARTY.md before redistributing any builds.

The portable archive includes NOTICES.txt, generated from local dependency packages. For a signed build, configure AUTOVOD_SIGN_CERT with your Windows code-signing certificate thumbprint and AUTOVOD_TIMESTAMP_URL with your HTTPS timestamp service. Ensure signtool.exe is on PATH. The packaging script stops on signing or verification failure. With no certificate configured the build remains unsigned.

Windows x64 is the tested target. macOS builds are experimental. Keep private match files, screenshots, review databases, credentials and analysis output out of commits and issue reports.

## Code signing policy

The current preview is unsigned. See the [Code signing policy](SIGNING.md) and [privacy policy](SIGNING.md#privacy-policy) for release checks, signing plans and network use.

## License

Original autovod code is available under the [MIT license](LICENSE). [Third-party materials](THIRD_PARTY.md), including footage and game assets, retain their own terms.
