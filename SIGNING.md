# Code signing policy

The [Windows preview](https://github.com/joeyholcknecht/autovod/releases) is unsigned. autovod is pursuing free code signing through [SignPath.io](https://signpath.io/) with a certificate from [SignPath Foundation](https://signpath.org/). The project applied on December 18, 2026 and is awaiting review. No current release claims their signature.

## Release responsibilities

[joeyholcknecht](https://github.com/joeyholcknecht) maintains the code, reviews outside contributions and is the sole release approver. Repository access and signing accounts require multi-factor authentication. Every signing request requires manual approval. The approver checks the source revision, build provenance, verification results and product versions before approving a release. Third-party executables are outside the scope of project signing.

Download installers from GitHub Releases. Compare the installer SHA-256 with its companion checksum to detect corruption. A checksum by itself cannot establish the publisher. For signed builds, check the Digital Signatures tab in Windows file properties before installing.

## Privacy policy

autovod stores recordings, review data and preferences locally. It does not collect usage analytics or check for app updates in version 0.13.0.

- Setup downloads media tools from [Gyan](https://www.gyan.dev/ffmpeg/builds/). Network services can see your IP address and request metadata.
- Starting or joining a review uses [Google](https://policies.google.com/privacy) STUN. Internet invites also exchange encrypted connection details via the [EMQX public broker](https://www.emqx.com/en/mqtt/public-mqtt5-broker). The broker can observe client addresses, random topics, timing and message sizes. LAN and manual invitations avoid that broker.
- Participants receive your display name, playback actions and shared annotations. The organizer shares the team roster. Peers can learn network addresses. Enabling video sharing or transfers lets teammates receive media or file metadata. Keep invitations private and connect only with people you trust.
- Optional downloads contact [GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) for tooling and the selected [YouTube](https://policies.google.com/privacy) or [Twitch](https://www.twitch.tv/p/en/legal/privacy-notice/) service for media.
- Optional AI coaching sends prompts and review summaries to the configured provider when requested. Review that provider’s privacy terms before sharing information. Local review works without an AI provider.

To avoid these optional connections, review local media without joining a room, downloading content or requesting online coaching.
