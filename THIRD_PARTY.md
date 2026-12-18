# Third-party components

autovod is independent of Activision, the Call of Duty League, TacMaps and streaming platforms. Their names identify compatible formats and services. The README screenshots and videos show excerpts of the FaZe Vegas vs M80 Boston broadcast and a TacMaps layer in use. Full recordings and reusable map assets are excluded.

- The desktop app uses React, Tauri, SQLite via rusqlite, and other dependencies pinned in package-lock.json and src-tauri/Cargo.lock. Refer to each upstream package for its terms.
- The Windows developer and portable setup scripts obtain [Gyan FFmpeg essentials](https://www.gyan.dev/ffmpeg/builds/) using the URL and SHA-256 in scripts/windows-media.json. Setup copies the supplied license alongside the programs. The Windows build includes GPL components such as x264. The macOS developer setup uses [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static).
- The optional guest downloader obtains [yt-dlp](https://github.com/yt-dlp/yt-dlp) separately and uses a locally installed Node.js runtime. The standalone Windows utility uses the .NET Framework.
- WebView2, system codecs and build tools are installed separately.

The Windows ZIP includes a generated NOTICES.txt with package versions, source links and available license texts. Supplementary license files in scripts/notices come from the upstream webview2-rs, rust-alloc-no-stdlib and Tauri repositories. The selectors crate uses the MPL 2.0 text shared with cssparser.

The source tree, portable ZIP and public NSIS installer exclude media binaries and yt-dlp. The public installer downloads the pinned FFmpeg archive from Gyan during setup, verifies SHA-256, and installs the supplied license with the tools. It includes NOTICES.txt. Tauri installers produced locally bundle media tools. Keep those bundled Tauri installers internal pending review of exact dependencies, license texts, corresponding source and build scripts, codec requirements and signing. Review notices and licenses for linked application dependencies before distributing a binary.

The [MIT license](LICENSE) covers original autovod code. Third-party software, broadcast footage, game artwork, trademarks and map assets remain subject to their respective rights and licenses.
