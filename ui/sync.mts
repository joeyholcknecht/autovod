import type { DrawingStroke } from "./Telestrator";
import {
  parseMain,
  type MainInfo,
  parseCaps,
  parsePeers,
  parseXfer,
  type Caps,
  type PeerInfo,
  type Xfer,
} from "./transfer.mts";

export type SyncComment = {
  t: number;
  author?: string;
  text: string;
  createdAt: number;
};

export type Team = { id: string; name: string; roster: string[] };
export type SyncMessage =
  | { type: "state"; playing: boolean; t: number }
  | {
      type: "draw";
      strokes: DrawingStroke[];
      t: number;
      saved?: boolean;
      note?: string;
    }
  | { type: "comment"; comment: SyncComment }
  | { type: "hello"; name: string }
  | { type: "room"; team: Team; online: string[]; peers?: PeerInfo[] }
  | Caps
  | Xfer
  | MainInfo
  | { type: "sdp"; desc: RTCSessionDescriptionInit };

export function encodeSignal(desc: RTCSessionDescriptionInit) {
  return btoa(JSON.stringify(desc));
}
export function decodeSignal(raw: string): RTCSessionDescriptionInit {
  if (raw.length > 64000) throw Error("Code too long");
  const { type, sdp } = JSON.parse(atob(raw.trim()));
  if (
    !["offer", "answer"].includes(type) ||
    typeof sdp !== "string" ||
    !sdp.startsWith("v=0")
  )
    throw Error("Invalid sync code.");
  return { type, sdp };
}
const label = (x: unknown): x is string =>
  typeof x === "string" &&
  !!x.trim() &&
  x.length <= 40 &&
  !/[\x00-\x1f]/.test(x);
const names = (x: unknown): x is string[] =>
  Array.isArray(x) && x.length <= 32 && x.every(label);
export function validTeam(x: any): x is Team {
  return (
    !!x &&
    typeof x.id === "string" &&
    /^[a-f0-9-]{36}$/.test(x.id) &&
    label(x.name) &&
    names(x.roster)
  );
}
export function roster(raw: string) {
  const result = Array.from(
    new Set(
      raw
        .split(/[,\n]/)
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  );
  if (!names(result))
    throw Error("Use up to 32 names, each 40 characters or less.");
  return result;
}
const time = (n: unknown) =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 604800;
function validStroke(s: DrawingStroke) {
  return (
    typeof s?.color === "string" &&
    /^#[0-9a-f]{6}$/i.test(s.color) &&
    Array.isArray(s.pts) &&
    s.pts.length <= 2000 &&
    s.pts.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p.every((n) => Number.isFinite(n) && n >= 0 && n <= 1),
    )
  );
}
export function parseSyncMessage(raw: string): SyncMessage | undefined {
  try {
    if (raw.length > 60000) return;
    const m = JSON.parse(raw);
    if (m.type === "hello" && label(m.name))
      return { type: "hello", name: m.name };
    if (m.type === "room" && validTeam(m.team) && names(m.online)) {
      const peers = m.peers === undefined ? undefined : parsePeers(m.peers);
      return {
        type: "room",
        team: { id: m.team.id, name: m.team.name, roster: m.team.roster },
        online: m.online,
        ...(peers ? { peers } : {}),
      };
    }
    if (m.type === "caps") return parseCaps(m);
    if (m.type === "main") return parseMain(m);
    if (m.type === "sdp") {
      const { type, sdp } = m.desc ?? {};
      if (
        ["offer", "answer"].includes(type) &&
        typeof sdp === "string" &&
        sdp.startsWith("v=0")
      )
        return { type: "sdp", desc: { type, sdp } };
      return;
    }
    if (m.type === "xfer") return parseXfer(m);
    if (m.type === "state" && time(m.t) && typeof m.playing === "boolean")
      return { type: "state", t: m.t, playing: m.playing };
    if (
      m.type === "draw" &&
      time(m.t) &&
      Array.isArray(m.strokes) &&
      m.strokes.length <= 150 &&
      m.strokes.every(validStroke) &&
      (m.note === undefined ||
        (typeof m.note === "string" && m.note.length <= 80))
    )
      return {
        type: "draw",
        t: m.t,
        strokes: m.strokes.map(({ color, pts }: DrawingStroke) => ({
          color,
          pts,
        })),
        saved: m.saved === true,
        note: m.note,
      };
    if (m.type === "comment") {
      const { t, text, author, createdAt } = m.comment;
      if (
        time(t) &&
        typeof text === "string" &&
        text.trim() &&
        text.length <= 160 &&
        (!author || label(author))
      )
        return {
          type: "comment",
          comment: {
            t,
            text,
            author: author || undefined,
            createdAt: Number.isSafeInteger(createdAt) ? createdAt : Date.now(),
          },
        };
    }
  } catch {
    return;
  }
}

function waitIce(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      if (pc.iceGatheringState === "complete") {
        pc.removeEventListener("icegatheringstatechange", done);
        resolve();
      }
    };
    pc.addEventListener("icegatheringstatechange", done);
    setTimeout(resolve, 1800);
  });
}

export const FILE_CHANNEL = "autovod-file";
const HIGH = 256 * 1024;

export class PeerSync {
  pc: RTCPeerConnection;
  dc?: RTCDataChannel;
  fc?: RTCDataChannel;
  onBinary = (_b: Uint8Array) => {};
  onFiles = () => {};
  onTrack = (_s: MediaStream) => {};
  private senders: RTCRtpSender[] = [];

  constructor(
    onStatus: (s: string) => void,
    onMessage: (m: SyncMessage) => void,
  ) {
    this.pc = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });
    const wire = (ch: RTCDataChannel) => {
      if (ch.label === FILE_CHANNEL) return this.wireFile(ch);
      this.dc = ch;
      // The joining side can send as soon as its channel opens, so a message can
      // arrive here before this side's own open event. Report the connection first
      // so early hello and capability messages are not dropped.
      let opened = false;
      const open = () => {
        if (opened) return;
        opened = true;
        onStatus("Connected");
      };
      ch.onopen = open;
      ch.onclose = () => onStatus("Disconnected");
      ch.onmessage = (e) => {
        open();
        const msg = parseSyncMessage(String(e.data));
        if (msg) onMessage(msg);
      };
    };
    this.pc.ondatachannel = (e) => wire(e.channel);
    this.pc.ontrack = (e) =>
      this.onTrack(e.streams[0] ?? new MediaStream([e.track]));
    this.pc.onconnectionstatechange = () => {
      if (
        this.pc.connectionState === "failed" ||
        this.pc.connectionState === "closed"
      ) {
        onStatus("Disconnected");
      }
    };
    this.wireChannel = wire;
  }

  private wireChannel: (ch: RTCDataChannel) => void;

  private wireFile(ch: RTCDataChannel) {
    if (this.fc && this.fc !== ch) return ch.close();
    this.fc = ch;
    ch.binaryType = "arraybuffer";
    ch.bufferedAmountLowThreshold = HIGH / 4;
    ch.onmessage = (e) => {
      if (e.data instanceof ArrayBuffer) this.onBinary(new Uint8Array(e.data));
    };
    ch.onopen = () => this.onFiles();
    ch.onclose = () => {
      if (this.fc === ch) this.fc = undefined;
      this.onFiles();
    };
  }
  /** Opens the separate binary channel once both sides report v0.13 support. */
  openFiles() {
    if (!this.fc && this.pc.connectionState !== "closed")
      this.wireFile(
        // Browsers that support data channel priority send playback and notes first.
        this.pc.createDataChannel(FILE_CHANNEL, {
          ordered: true,
          priority: "very-low",
        } as RTCDataChannelInit),
      );
  }
  get filesReady() {
    return this.fc?.readyState === "open";
  }
  private outbox: {
    bytes: Uint8Array;
    done: () => void;
    fail: (e: Error) => void;
  }[] = [];
  private draining = false;
  /**
   * Queues one frame. Frames leave in order and only when the channel has buffer
   * room, so control messages on the other channel stay responsive.
   */
  sendFrame(bytes: Uint8Array): Promise<void> {
    if (this.fc?.readyState !== "open")
      return Promise.reject(Error("Transfer channel closed"));
    return new Promise((done, fail) => {
      this.outbox.push({ bytes, done, fail });
      void this.drain();
    });
  }
  private async drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.outbox.length) {
        const ch = this.fc;
        if (ch?.readyState !== "open") {
          for (const f of this.outbox.splice(0))
            f.fail(Error("Transfer channel closed"));
          return;
        }
        if (ch.bufferedAmount > HIGH) {
          await new Promise<void>((resolve) => {
            const done = () => {
              ch.removeEventListener("bufferedamountlow", done);
              ch.removeEventListener("close", done);
              resolve();
            };
            ch.addEventListener("bufferedamountlow", done);
            ch.addEventListener("close", done);
          });
          continue;
        }
        const f = this.outbox.shift()!;
        try {
          ch.send(f.bytes as Uint8Array<ArrayBuffer>);
          f.done();
        } catch (e) {
          f.fail(e as Error);
        }
      }
    } finally {
      this.draining = false;
    }
  }

  /**
   * Adds the organizer's playback as a live stream and returns a renegotiation offer.
   * Tuned for game footage: keeps resolution, lets frame rate drop under load.
   */
  async startStream(stream: MediaStream, maxBitrate = 8_000_000) {
    if (this.senders.length) return;
    for (const track of stream.getTracks()) {
      if (track.kind === "video" && "contentHint" in track)
        track.contentHint = "detail";
      const sender = this.pc.addTrack(track, stream);
      this.senders.push(sender);
      if (track.kind !== "video") continue;
      const p = sender.getParameters();
      const h = track.getSettings().height ?? 1080;
      p.encodings = [
        {
          ...(p.encodings?.[0] ?? {}),
          maxBitrate,
          maxFramerate: 60,
          scaleResolutionDownBy: Math.max(1, h / 1080),
        },
      ];
      (
        p as RTCRtpSendParameters & { degradationPreference?: string }
      ).degradationPreference = "maintain-resolution";
      await sender.setParameters(p).catch(() => {});
    }
    return this.renegotiate();
  }
  async stopStream() {
    if (!this.senders.length) return;
    for (const s of this.senders.splice(0)) this.pc.removeTrack(s);
    return this.renegotiate();
  }
  get streaming() {
    return this.senders.length > 0;
  }
  private async renegotiate() {
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    return this.pc.localDescription!.toJSON() as RTCSessionDescriptionInit;
  }
  /** Applies an in-room renegotiation. Returns an answer when given an offer. */
  async applyRemote(desc: RTCSessionDescriptionInit) {
    await this.pc.setRemoteDescription(desc);
    if (desc.type !== "offer") return;
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    return this.pc.localDescription!.toJSON() as RTCSessionDescriptionInit;
  }

  async createInvite(): Promise<string> {
    this.wireChannel(this.pc.createDataChannel("autovod-sync"));
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await waitIce(this.pc);
    return encodeSignal(this.pc.localDescription!);
  }

  async acceptInvite(inviteCode: string): Promise<string> {
    await this.pc.setRemoteDescription(decodeSignal(inviteCode));
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    await waitIce(this.pc);
    return encodeSignal(this.pc.localDescription!);
  }

  async acceptAnswer(answerCode: string): Promise<void> {
    await this.pc.setRemoteDescription(decodeSignal(answerCode));
  }

  send(msg: SyncMessage) {
    if (this.dc?.readyState === "open") {
      const raw = JSON.stringify(msg);
      if (
        new TextEncoder().encode(raw).length > 60000 ||
        this.dc.bufferedAmount > 1000000
      )
        throw Error("Room busy or drawing too large. Try fewer strokes.");
      this.dc.send(raw);
    }
  }

  close() {
    this.fc?.close();
    this.dc?.close();
    this.pc.close();
  }
}
