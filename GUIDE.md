# autovod review guide

## Windows updates

Install 0.14.0 manually once if you have an earlier build. Check **Updates** in the footer for your version, **Check now** and the automatic check preference. When a new release appears choose **Update now** or **Later**. Finish active work, leave any room, save drafts and pause before installing. The app verifies the installer, closes and reopens. The updater targets the standard per-user installation. Portable users can install to that location or download a replacement archive separately. If verification fails, keep your current build and check the official GitHub release.

## Team workspaces

Open **Teams · Live sync**, enter a display name, then choose **Create a review** or **Join a review**.

1. To create, open the recording first, choose **Create a review** and **New workspace**. Add a team name and up to 32 roster names separated by lines or commas. **Save workspace** stores the selected team in this device's WebView profile. Select a saved team to edit it before starting a room.
2. Teammates with their own copy open the same recording. Teammates without it can stream or download it instead (see below). v0.12 and v0.13 devices can share a room for playback, notes and drawings. The app checks approximate duration only. Confirm it is the same cut. A roster entry is a display label, not an authenticated identity or an access restriction.
3. Leave **Internet · one code** selected for remote teammates, or choose **Trusted LAN · one code** on the same private network. To share video, enable **Let teammates without this recording stream it or download it from me** before choosing **Create invite code**. Send the code privately to one teammate. They choose **Join a review**, paste it and choose **Join with local recording**, **Stream** or **Download**. The app returns the connection details automatically. Select **Watch together** after the roster appears. Each invite is single use and expires after three minutes. Create a fresh invite for the next person.
4. The organizer shares the selected roster with participants. The received team snapshot is saved locally and refreshed on reconnection. Edits made offline on another device do not merge. Close the panel to review together. Play, pause or seek from any participant. The organizer must stay online.
5. Add a note from **Notes**, or use **D · Draw** on a paused or playing video. Hosts, stream viewers and members with local copies can draw together. Each person controls their own preview with Undo, Ctrl+Z or Clear. Close Draw to remove an unsaved preview. Everyone connected receives new notes and live drawing previews. **Save drawing** records the current timestamp. Local viewers save it to the review. Stream viewers keep up to 100 recent shared drawings in memory until leaving or opening the matching recording. New annotations are stored with that recording's SQLite review. Old notes are not broadcast to late joiners. Deletion is local. Tactical board ink stays local. Annotations are recording-specific and remain visible when switching teams on the same device.
6. **Leave room** disconnects a participant. **End room** disconnects everyone. Open the matching local recording through Import video or Library without leaving. It resumes at the shared time. A different duration is rejected and a known download checksum is verified. When no checksum is available, confirm you have the same cut. End the room to change the organizer’s source. A direct WebRTC route is required. Google STUN helps establish connectivity. There is no TURN relay. If a code stalls, cancel it and try a fresh exchange. Different networks, autoplay policies and restrictive firewalls can affect connection and playback. No account or video upload is required.

### Connection troubleshooting

**Internet** requires both devices to reach the [EMQX public test broker](https://www.emqx.com/en/mqtt/public-mqtt5-broker) over secure WebSockets on port 8084. Each invite has a random key. The app encrypts connection descriptions with AES-GCM and requests no message retention. Treat the invite as a password. The broker can see IP addresses, random topics, timing and message sizes. It never receives the invite key, notes or footage. If signaling is unavailable, try manual exchange. If signaling succeeds but WebRTC fails, try a different network. A production broker and TURN fallback remain future work.

**Trusted LAN** uses a temporary TCP listener on the organizer’s private IPv4 interface. Its code contains a network address and a private key for exchanging encrypted WebRTC descriptions. Keep it out of screenshots and public chat. A direct connection between devices is required. Guest networks, client isolation, VPN routing and firewalls can prevent it. No firewall rules are changed by the app.

For older versions or to avoid public signaling, choose **Manual · two codes** before creating an invite. Send the invite, have the teammate return their generated join code and select **Connect teammate** on the organizer. This fallback also requires a viable WebRTC path. No mode provides a media relay.

## Join without the recording

Before creating the invite, the organizer can tick **Let teammates without this recording stream it or download it from me**. This turns on recording transfers for the organizer. When a teammate pastes an invite and the matching recording is not open on their device, they choose:

- **Stream · no download.** The organizer's player is sent as a live video stream, like a video call. It can show the current paused frame before the organizer presses Play. It saves no file and is compressed (up to 8 Mbps, 1080p and 30 fps), follows the organizer's player, and offers Play, Pause and ±10 s for the whole room. Notes, drawings, clips and analysis need the recording itself.
- **Download · best quality.** The viewer picks a folder. The full recording downloads with the checks described under Recording transfers, while the stream plays meanwhile. Once verified, it opens automatically at the room's current time and the stream stops. If the folder already holds an identical copy, it opens right away.

If the organizer has not ticked the option, the teammate is told to open their own copy. Each stream is encoded separately, so each streaming teammate adds upload and CPU load on the organizer's PC. A v0.12 organizer cannot stream or send the recording.

## Recording transfers

Transfers are optional and off by default. They let a teammate send you their POV recording through an existing room, so you can open it beside the main video.

1. Start or join a room as above. In **Teams · Live sync**, tick **Allow sending and receiving recordings in this room** on each device that should take part. A device that leaves this off, and any v0.12 device, never receives offers. If the organizer runs v0.12, the room stays playback-only.
2. To send, tick one or more teammates, choose **Send a recording…** and pick one video file (MP4, MOV, WebM, MKV or M4V). autovod computes its SHA-256 checksum, then asks you to confirm. Folders cannot be sent.
3. The recipient sees the offer in the **Transfers** panel at the lower right with your display name, the file name and its size. Nothing is read from your disk until they choose **Accept…** and pick a destination folder. **Decline** or ignoring the offer for two minutes ends it.
4. Before receiving, autovod checks free space in that folder and looks for an identical copy among recordings it has already checked and same-size videos in the folder. If one exists, nothing is sent and the panel offers **+ POV** for the existing file.
5. Progress, speed and **Cancel** appear on both sides. Each 64 KB chunk is checked before it is written and a damaged chunk is requested again. The finished file is checked against the sender's checksum, then saved under its own name. If that name is taken, autovod adds (2), (3) and so on. Existing files are never replaced.
6. If a connection drops or someone cancels, the partial file stays in the destination folder as .(checksum).autovod-part. After reconnecting, the sender chooses **Resume** and the recipient accepts into the same folder. The transfer continues from the last verified chunk. **Discard partial** deletes the partial file.

Only the file name, size and checksum are shared with the room, never local paths. When two members exchange a file, the organizer's device relays the chunks in memory without saving them. **Upload limit** caps your sending speed. Each person can make at most six offers a minute and have three offers or transfers open at once. Transfers use the same direct WebRTC connection as the room, so they are only as reliable as that connection.

## Align POVs

Use **+ POV** to open up to three more recordings beside the main video, then choose **Sync** on a POV.

- **Audio match** compares the sharp sounds in 20 seconds of the main video's audio around the playhead with the POV's audio. The label shows the result, its uncertainty in milliseconds and a high, medium or low confidence. A low-confidence match is reported but not applied. Matches work best when both recordings contain the same game audio. Caster commentary and music reduce confidence.
- **Clock** estimates the offset from the recordings' creation timestamps, or from modification time minus duration when a file has none. Device clocks are not verified, so the estimate is marked low with an uncertainty of 2 to 5 seconds. Use it as a starting point for Audio match.
- **Align here** locks the POV's current frame to the main video's current frame. **−1f / +1f** nudge by one 60 fps frame and **−0.1s / +0.1s** by a tenth of a second.
- Recordings made on different devices can drift apart slowly. Align or match audio at two points at least a minute apart, or choose **Check drift** to measure audio near the start and end of the overlap. autovod then adjusts the offset over time and plays the POV at a matching rate. Drift above 2,000 ppm is treated as a mistake and ignored. **Reset drift** clears it.

When a POV starts later or ends earlier than the main video, its tile shows **No footage at this point** and pauses until the overlap returns. Alignments are stored with the main video's review, keyed by the POV file. Older v0.12 builds still read a constant offset.

## Downloads and map review

Choose **Download VOD** and paste one public YouTube video or Twitch /videos/ link per line. Use only recordings you have permission to download. Choose Native 1080p60, Best available or Up to 720p. Check Analyze HUD and optionally Player tracking for new reviews. Start queue, then keep autovod open. Pause and stop apply after the current item. Verified files appear in footage and Library. Existing reviews are preserved. Guest access only, with no login or browser cookies. Restricted recordings, channels, live streams and playlist-only links are unsupported. The Windows preview needs Node.js 24 on PATH, downloader/bin/yt-dlp.exe and the existing FFmpeg tools.

### Tactical map drawing and playback

Open **Maps → Draw** to pause and annotate with the four pen colors. Ctrl+Z or Undo removes one stroke in either drawing tool. Clear removes all strokes from the current drawing. Save map drawing keeps the overlay with this review, chapter and background. Use Hide ink to watch without it. Cancel or Escape drops the current edits. Without an open recording, drawings last until you close the board. Video notes and map drawings are separate.

A gold ring marks a likely S&D bomb carrier when the number and badge are readable. Crowded numbers need supporting positions on both sides. The tactical view checks for a return to live play after a recap inside a long Hijack or S&D cut. These playback estimates do not change saved statistics.

Choose **Maps** in the header to browse the nine local MW4 maps, or **Series → Open tactical map** on a recognized chapter. Select an objective overlay and toggle callouts. For live movement, open a recognized chapter. The board reads 6-second windows in S&D and Hijack and 12-second windows in other modes. Unnumbered dots are team estimates. A dashed player ring marks a brief interpolated gap. The board can recognize unnamed chapters from local map outlines, and uses a VOD reference frame when alignment fails. Retry alignment on a clear gameplay frame. Follow VOD restores automatic switching after browsing manually. Run Player tracking for saved heatmaps and full movement history. The map shares playback with the VOD. Select all players or one slot, change trail length, and press Escape to return. Follow VOD switches recognized arenas and mode overviews. Standard scans can show an estimated active hill when alignment and ownership evidence agree. Choosing an arena or overlay manually turns following off. Numbered reference layers may differ from broadcast order. The team and player heatmaps automatically try the matched background. Use the TacMaps / VOD map switch to compare.

The optional local collection is installed separately from autovod. Extract the authorized MW4 pack, open Maps → Import maps, and select the extracted folder. You can also select a single arena folder. The importer adds missing layers and keeps existing files. For Lotus the expected base filename is Lotus\Lotus_Base.webp. Missing layers do not trigger downloads. Without a reliable match, the review panels use the broadcast minimap.

Before **Analyze HUD** or **Rescan**, optionally check **Player tracking**. After HUD analysis it scans all detected maps for all eight slots, including when HUD analysis uses quick mode. This adds a second decoding pass. The progress bar restarts for the tracking stage and updates after each 30-second chunk. Cancel keeps completed maps and the saved HUD scan. MP4 exports also show encoding progress.

In **Coaching**, detection confidence shows the share of readable samples across the event windows for each metric. This is evidence coverage. Even 100% can include incorrect readings. Open an event, inspect the footage and mark **Correct** or **Incorrect** in Coaching for a separate manual agreement rate. Click the same rating again to clear it. Checks stay local and do not edit footage or recalculate performance.

Choose **Coaching** in the top bar to review saved standard scans. Select your team, matches or scrims, mode, map and opponent. **Review team assignments** lets you include a recording with a missing or incorrect name by selecting its series side. These temporary choices reset when you change teams or close the dashboard. To retain names, edit the teams in the original review. Quick scans, missing files and changed files do not contribute.

With two or more eligible recordings, compare one against the others. Select a metric to see supporting events, then choose a timestamp to open that recording. **Copy practice plan** copies the filtered figures and up to ten examples for the selected metric. Everything runs locally without an AI provider.

Open **Series → Suggested highlights** on a standard scan. Filter suggestions, jump to an event or choose **Trim**. Save adds the edited selection to the reel. Direct MP4 export works without saving. Existing standard reviews can suggest Hardpoint and lane events. A fresh standard scan enables roster events and replaces existing ranges and score corrections after confirmation.

In the clip editor, toggle the 9:16 preview for portrait export. Choose blurred fit to retain the full image or fill crop to adjust horizontal framing. Save preserves each clip's crop position. For a full reel choose the output layout above **Export reel**. Original framing remains the default. Optional captions burn labels and notes into the video. Choose an unused MP4 filename.

Open **Series → Player tracking → Track all 8 slots** on an analyzed map. Choose a screen slot or saved roster name, select a 5–30 second trail and toggle Heat. Select a cell to jump to its first sighting. Next sighting advances through observations. Scans run locally in 30-second chunks and cancellation takes effect between chunks. Completed tracking is saved with the review. No full HUD rescan is required. The detector estimates positions from visible numbered labels on the tested CDL layout. Missing and ambiguous labels cause gaps.

Space toggles playback once with either the video or timeline focused. Expand **Early rotations & spawn control** under a Hardpoint map after a standard scan. Select a hill for 15 seconds of lead-in, a team for its first qualifying setup, or a Near/Far estimate for the possible respawn. A dash indicates insufficient evidence. Old scans without positions and ownership require a fresh standard scan. Preserve manual corrections before rescanning.

For precise Hardpoint review, use a standard scan and expand **Hill breakdown**. Click a first point, break, ignored score or hold streak to review it. Break time measures seconds between the first scoring tick and the opponent’s first scoring tick. Rotation margins follow the focus team, defaulting to the left side. Quick scans still provide navigation and estimated points. Back up existing corrections before replacing a saved scan.


## Jump to a Hardpoint hill

Launch **Start-Desktop.cmd**, open a recording and select **Analyze HUD**. A saved 0.3 review offers **Find hills & maps** to add observations using its existing scan mode without removing corrections. If an older timeline has no scores, save any wanted clips and rescan.

Select **Series** and click a named map above the player. Hardpoint sections have timestamped P buttons grouped by rotation. Click one to seek. Press **[** for the previous hill or **]** for the next, including jumps between maps. An unnumbered Hill button means the opening point or map cycle was uncertain. Use the standard scan for timing. Quick scan can land several seconds late.

Use **Edit map** to fix the name, point, rotation or time. **Here** uses the paused playhead. Add missing jumps or remove incorrect ones, then Save. **Restore detection** removes the saved overrides for that map. Manual map and hill overrides persist through rescans until restored.

Hardpoint maps also show an evidence-backed **Hill breakdown** in the Series panel: points gained per hill by screen side (Left – Right), hold/split/neutral outcomes, contested seconds, break timestamps, coverage, unknown/gap intervals, rotation totals and Rotation 1 vs Rotation 2+ comparisons. Click any hill, break, contested badge, gap or rotation cell to seek directly to the supporting footage. Use standard decoding for exact second-level contested and neutral timing.

## Series review

Open a supported recording, then click **Analyze HUD**. If a previous review opens without map buttons, use **Rescan** only after saving any wanted clips. Rescanning replaces the timeline and score edits after confirmation. The reel is retained.

- **Series** groups detected map numbers and game modes. Select a map above the player to jump to the first readable score. Expand score observations to seek to a change or edit the left and right values. The score button below the video edits the current sample. An asterisk marks a correction. Restore OCR reverts it.
- On Search & Destroy maps, R1, R2 and subsequent buttons jump to the first observed score for that round. Missing buttons indicate insufficient evidence. Check possible replays against the video. Everything remains accessible on Timeline.
- Default analysis decodes the video and samples once per second. Optional **Quick scan** uses keyframes. Use it to find chapters faster, then check timing against the source. It may lag by several seconds or miss short events.

## Separate YouTube downloader

Double-click **Start-Downloader.cmd** to queue authorized video links for verified 1080p60 downloads into footage/. See [downloader instructions](downloader/README.md).

## Playback and reel controls

1. Click a row to seek. Use Space to play, arrows for five-second jumps, or scrub the colored tracks. Edit a range to adjust seconds, label and note. Save corrects the timeline. Keep in reel copies the edited range to the reel. For a custom clip press I at the start, then O at the end and Save.
2. Import JSON reads the clips from a prototype session object or a reel array for the attached source. Save list writes the reel array. Export reel writes a chronological H.264 MP4 with AAC if audio exists. Choose a new filename on NTFS or another hard-link-capable filesystem. Allow space for temporary clips and the assembled reel.
