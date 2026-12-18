# autovod review guide

## Team workspaces

1. Open **Teams · Live sync**, enter a display name and choose **New workspace**. Add a team name and up to 32 roster names separated by lines or commas. **Save workspace** stores the selected team in this device's WebView profile. Select a saved team to edit it before starting a room.
2. Open the same local recording in v0.12 on each device. The app checks approximate duration only. Confirm it is the same cut. A roster entry is a display label, not an authenticated identity or an access restriction.
3. The organizer chooses **Create invite code**. Send that code privately to one trusted teammate. They enter a display name, paste the invite and choose **Generate join code**. Return the reply to the organizer for **Connect teammate**. Wait for the online count to increase and repeat for each additional person. Codes are single-use connection details, never permanent passwords. Keep codes and screenshots of them private.
4. The organizer shares the selected roster with participants. The received team snapshot is saved locally and refreshed on reconnection. Edits made offline on another device do not merge. Close the panel to review together. Play, pause or seek from any participant. The organizer must stay online.
5. Add a note from **Notes**, or pause and use **D · Draw** on the video. Everyone connected receives new notes and live drawing previews. **Save drawing** keeps a copy on each connected device. New annotations are stored with that recording's SQLite review. Old notes are not broadcast to late joiners. Deletion is local. Tactical board ink stays local. Annotations are recording-specific and remain visible when switching teams on the same device.
6. **Leave room** disconnects a participant. **End room** disconnects everyone. Changing files also disconnects the device. A direct WebRTC route is required. Google STUN helps establish connectivity. There is no TURN relay. If a code stalls, cancel it and try a fresh exchange. Different networks, autoplay policies and restrictive firewalls can affect connection and playback. No account or video upload is required.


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
