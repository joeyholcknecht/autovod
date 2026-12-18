# Code signing policy

The [Windows preview](https://github.com/joeyholcknecht/autovod/releases) has no Windows Authenticode publisher signature. autovod is pursuing free code signing through [SignPath.io](https://signpath.io/) with a certificate from [SignPath Foundation](https://signpath.org/). The project applied on December 18, 2026 and is awaiting review. No current release claims their signature.

## Update integrity

Windows 0.14.0 and later use Tauri updater signatures. The client checks the installer and signed version against its embedded public key. This signature protects updates independently of Windows publisher identity. To prepare a release, build the portable archive and Windows installer, apply any approved publisher signature first, then run `scripts/sign-update.ps1` on the maintainer’s signing machine. Test with `cargo run --locked --manifest-path src-tauri/Cargo.toml --example verify_update`. Attach the final EXE, .sig, .sha256 and latest.json together to the matching GitHub release. Never commit private keys or password files.

## Release responsibilities

[joeyholcknecht](https://github.com/joeyholcknecht) maintains the code, reviews outside contributions and is the sole release approver. Repository access and signing accounts require multi-factor authentication. Every signing request requires manual approval. The approver checks the source revision, build provenance, verification results and product versions before approving a release. Third-party executables are outside the scope of project signing.

Download installers from GitHub Releases. Compare the installer SHA-256 with its companion checksum to detect corruption. A checksum by itself cannot establish the publisher. For signed builds, check the Digital Signatures tab in Windows file properties before installing.

## Privacy policy

autovod stores recordings, review data and preferences locally. It does not collect usage analytics. Starting with 0.14.0, Windows checks GitHub Releases for updates on launch and every six hours. GitHub receives standard request information including your IP address. You can disable these checks in Updates. Installing an update requires a click.

- Setup downloads media tools from [Gyan](https://www.gyan.dev/ffmpeg/builds/). Network services can see your IP address and request metadata.
- Starting or joining a review uses [Google](https://policies.google.com/privacy) STUN. Internet invites also exchange encrypted connection details via the [EMQX public broker](https://www.emqx.com/en/mqtt/public-mqtt5-broker). The broker can observe client addresses, random topics, timing and message sizes. LAN and manual invitations avoid that broker.
- Participants receive your display name, playback actions and shared annotations. The organizer shares the team roster. Peers can learn network addresses. Enabling video sharing or transfers lets teammates receive media or file metadata. Keep invitations private and connect only with people you trust.
- Optional downloads contact [GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) for tooling and the selected [YouTube](https://policies.google.com/privacy) or [Twitch](https://www.twitch.tv/p/en/legal/privacy-notice/) service for media.
- Optional AI coaching sends prompts and review summaries to the configured provider when requested. Review that provider’s privacy terms before sharing information. Local review works without an AI provider.

To avoid these optional connections, review local media without joining a room, downloading content or requesting online coaching.
