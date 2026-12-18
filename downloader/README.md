# autovod VOD Downloader

The autovod desktop header also offers Download VOD for guest YouTube and Twitch recordings, quality presets and optional analysis. The standalone utility keeps its native 1080p60 preset. Twitch VOD filenames use [twitch-vod-ID].

Double-click Start-Downloader.cmd in the autovod folder. Paste one YouTube video URL per line, then click Download queue. Open footage folder shows the completed recordings. Double-click a queue row for its full status. Clear empties the window only.

This Windows utility runs separately from the desktop application. Use only for downloads permitted by the platform and rights holder. It does not read browser cookies or sign in. Restricted videos, active livestreams and playlist-only links are unsupported. A video link with a playlist parameter queues only the individual video.

## Behavior

- Downloads one video at a time. Pause after current holds the next video. Closing during processing offers to finish the current video and discard the remaining queue. Paste the links again to retry. The list is not persisted.
- Selects native 1920 by 1080 video at 59.94 or 60 fps with audio. It never upscales or invents frames. H.264 and AAC are preferred. Other matching codecs are converted locally with FFmpeg and can take considerably longer. Percentages apply separately to each stream.
- FFprobe checks dimensions, average frame rate, audio presence and final codecs. This metadata check cannot guarantee every frame decodes. Completed files appear in footage as Title [YouTubeID].mp4 via an NTFS hard link. Do not relocate the temporary state folder to a different drive. Allow roughly three times the download size in free space during merging.
- Repeated URLs and existing verified filenames with the matching ID suffix are skipped. Older files without that suffix cannot be matched reliably. Failed downloads can leave partial media in downloader/state for retry. If an interrupted job keeps failing, inspect its temporary folder with the program closed.
- Only the downloader accesses YouTube. Existing footage is never uploaded. The desktop build does not bundle this utility.

## Developer setup

Windows x64, .NET Framework 4.8, Node.js 24 on PATH, and the project media binaries in src-tauri/bin. From project root in PowerShell, use npm.cmd run media if the media binaries are missing. Then run:

    .\downloader\Update.ps1
    .\downloader\Build.ps1
    node --test downloader/test.mjs
    .\Start-Downloader.cmd

Update.ps1 fetches the latest official yt-dlp.exe from https://github.com/yt-dlp/yt-dlp and checks its GitHub SHA-256 digest. Run it again with the downloader closed if YouTube changes. Keep the binary local and review the upstream bundled component licenses before any redistribution.

Verified locally with yt-dlp 2026.12.12. The Windows form accepted a two-row batch, and an offline test used a loopback fixture with separate audio and video streams to check download, merge, duplicate handling and 30 fps rejection. YouTube format selection was simulated on the project demo. A full external VOD transfer remains untested.
