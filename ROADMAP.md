# autovod · Developer handoff

## Starting point · v0.13.0

This Windows desktop preview uses React, TypeScript, Rust, Tauri 2, SQLite, FFmpeg and WebView2. Continue the existing implementation. Keep local review free, independent and account-free. Preserve original recordings, saved reviews, corrections and exports. Do not introduce passwords, browser cookie access or uploads by default. Treat video metadata, room messages and imported files as untrusted. Never commit source footage, generated review data, private screenshots, signaling codes or credentials.

Read README.md, GUIDE.md and THIRD_PARTY.md before editing. In the original checkout also read AGENTS.md, PROJECT-BRIEF.md, DESKTOP.md and HANDOFF.md. Those development notes are local. Check git status and the latest commits first. Preserve unrelated changes. Use the configured repository owner as the sole author and committer. Never add co-author trailers. Ask before publishing if the current request does not authorize a push.

### Where to start

- ui/room.mts manages the local profile, saved teams, selected roster, member presence, peer slots (p0 organizer, p1–p7 members), the v0.13 capability handshake and WebRTC relay. ui/SyncModal.tsx handles team editing and individual invite exchanges. ui/sync.mts handles the JSON control channel, the separate ordered binary channel autovod-file and wire validation.
- ui/transfer.mts holds the transfer protocol: message validation, name sanitizing, the organizer Hub (routes, offer limits, drops), the per-device Transfers state machine (consent, window of 32 × 64 KiB chunks, acks, rewinds, resume, cancel) and the rate cap. src-tauri/src/transfer.rs reads only user-picked files, writes only into user-picked folders, checks free space, verifies each chunk's SHA-256, verifies the final SHA-256, deduplicates via the media_hash SQLite table and links to an unused name. ui/TransferPanel.tsx is the opt-in UI and floating dock.
- ui/align.mts models POV offsets with drift and evidence. src-tauri/src/align.rs provides audio onset cross-correlation and container clock reads. ui/MultiPov.tsx shows evidence, gaps and manual controls. review.povAlign stores the model and review.povOffsets keeps a constant offset for older builds.
- ui/main.tsx wires the video element, inbound annotation queue and local review persistence. ui/Telestrator.tsx draws normalized strokes. ui/MultiPov.tsx handles local secondary recordings. src-tauri/src/main.rs owns SQLite, file authorization and media jobs.
- ui/Dashboard.tsx and ui/coaching.mts provide cross-session analysis. ui/series.mts, ui/hardpoint.mts, ui/rotations.mts and ui/players.mts derive evidence. Avoid hardcoded results or match-specific timestamps.
- Internet invites use AVNET1 with a single-use AES-GCM key and the public EMQX test broker. Replace test infrastructure with managed signaling and add short-lived TURN credentials before broad rollout. One-code joins on a trusted LAN use ui/lobby.mts and src-tauri/src/lobby.rs for a temporary encrypted exchange. Manual AV12 offers remain available for older builds and remote connections. ui/stream.ts supplies paused and moving frames. The organizer sends playback snapshots every two seconds. Members can open a matching recording without disconnecting. Capabilities are negotiated in-room. The organizer must remain online. Up to eight slots exist. Three WebView2 instances and four browser profiles have been tested on one machine. No production signaling service, TURN, host migration, authenticated identity or history replay. Transfers are opt-in per device and relayed by the organizer between members. The connected roster is a snapshot. Notes and saved video strokes persist by recording, not by team. Tactical board edits and deletes stay local. Version 0.14.0 tracks live video drawing previews by peer, including streaming viewers. Windows update checks use a version-bound Tauri signature. The public installer remains unsigned by a Windows publisher until SignPath approval.
- The portable Windows preview is unsigned. macOS remains experimental. Do not report cross-network reliability, tracking accuracy or signing without evidence.

### Windows verification for each release

Use Node 24 and stable Rust MSVC. In PowerShell use the following from the repository root. Install dependencies and media once on a fresh checkout. Close only the project's running debug executable before the locked build.

~~~powershell
$env:Path = "$HOME\.cargo\bin;" + $env:Path
npm.cmd ci
npm.cmd run media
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
node tests/rooms.cjs
node tests/transfer-rtc.cjs
npm.cmd run portable
~~~

tests/transfer-rtc.cjs uses Microsoft Edge on Windows, or the browser at CHROME. For native transfer and hashing speed run cargo test --release --locked transfer_throughput -- --ignored --nocapture from src-tauri.

Launch with npm.cmd run desktop. Check the generated ZIP and checksum under release/. The desktop tests use synthetic footage, temporary WebView profiles and local review records. Run one or two authorized local VODs for a targeted check. Report exactly what was tested, remaining limitations and paths changed. Update the docs, project version and both lockfiles. Never silently skip a failing check.

## v0.13 status · 18 December 2026

Implemented opt-in recording transfer, POV alignment and joining without the recording (live stream via an in-room renegotiated video track, or download of the main recording with automatic switch-over) on the existing rooms. The team panel starts with Create a review / Join a review. See GUIDE.md for behavior, privacy and storage, and the local DESKTOP.md entry for measurements. The main video element now uses crossOrigin="anonymous" so the organizer can capture it for streaming; the asset protocol returns a matching CORS header, but this needs the Windows desktop check. Members repeat their hello and capability messages every 3 s until the organizer answers, after early messages were seen to go missing in loopback tests. Remaining gaps: stream quality and organizer load with several viewers are unmeasured on real hardware, no transfers across rooms or without the organizer, no TURN, no measurement over two physical networks yet, no UI automation of the native file and folder pickers, audio alignment depends on shared game audio and has not been measured on independently labeled real POV pairs.

## Claude prompt · v0.13

Continue autovod from the latest v0.12 commit. Follow the starting instructions and verification checklist in ROADMAP.md. Build opt-in peer-to-peer recording transfer and synchronized POV alignment on the existing team rooms. Begin with a compatibility handshake. Keep controls responsive by separating bounded binary transfer from control messages. Require explicit sender and recipient consent, sanitized filenames, destination selection, free-space checks, rate limits, progress, cancel, resume, per-chunk integrity and final file verification. Never expose local paths, accept arbitrary file reads, overwrite files or automatically send a folder. Deduplicate existing media. Retain lightweight playback-only rooms. Align POVs using clock or audio evidence, show uncertainty and allow manual offsets with drift correction. Persist offsets per recording. Test three peers, dropped links, corrupted chunks, duplicate names, mixed versions, differing recording lengths and unchanged offline playback. Document privacy, storage and measured performance. Complete this milestone before moving to v0.14.

## Claude prompt · v0.14

Continue the latest verified autovod v0.13 build. Follow ROADMAP.md and preserve existing transfers, rooms and local review. Build competitive intelligence in the existing Coaching dashboard. Add team-scoped review associations, editable opponent identities and aliases, historical matchup comparisons, player report cards, map pick and ban recommendations and practice priorities. Separate scrims from matches and opponent data from your own. Show sample size, date range, denominators, confidence and direct timestamp links to the evidence behind each recommendation. Handle uncertain roster identities and team-side swaps explicitly. Avoid false precision and abstain when evidence is insufficient. Keep all calculations local and make results exportable. Test sparse or contradictory observations, duplicate imports, team isolation, corrections and migrations. Verify on one or two authorized VODs, update documentation and report remaining gaps.

## Claude prompt · v1.0

Continue the latest verified autovod v0.14 build. Follow ROADMAP.md. Prepare a stable Windows release. Audit data migrations, backup and recovery, permission boundaries, untrusted room traffic, transfer consent, interruption recovery, onboarding, keyboard accessibility, high-DPI layouts, missing media and error messages. Add performance regression tests for idle, playback, scan, export and three-peer review. Evaluate detection on independently labeled held-out footage, report misses and timing errors separately by mode. Exercise clean install, upgrade, uninstall and portable recovery on Windows. Add verified signed updates with rollback protection only when real signing infrastructure is available. Never commit keys or claim an unsigned build is signed. Keep updates disabled if trust cannot be verified. Run all checks, prepare checksums, changelog, notices, release notes and a clear go/no-go list. Get explicit release authorization before publishing installers or tagging v1.0.
