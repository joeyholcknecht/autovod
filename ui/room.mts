import { PeerSync, validTeam, type Team, type SyncMessage } from "./sync.mts";
import {
  Hub,
  PROTOCOL,
  Transfers,
  type MainInfo,
  type Need,
  type Prepared,
  type PeerId,
  type PeerInfo,
  type Store,
  type Xfer,
} from "./transfer.mts";

import { Lobby, fetchLobby, parseLobby } from "./lobby.mts";
const key = "autovod.teams.v1";
type Profile = { name: string; teams: Team[]; selected: string };
export function readProfile(storage: Pick<Storage, "getItem">): Profile {
  try {
    const p = JSON.parse(storage.getItem(key) || "null");
    if (
      p &&
      typeof p.name === "string" &&
      Array.isArray(p.teams) &&
      p.teams.every(validTeam)
    )
      return { name: p.name, teams: p.teams, selected: p.selected };
  } catch {}
  return { name: "", teams: [], selected: "" };
}
export function withTeam(p: Profile, team: Team): Profile {
  if (!validTeam(team)) throw Error("Check the team name and roster.");
  return {
    ...p,
    teams: [team, ...p.teams.filter((t) => t.id !== team.id)],
    selected: team.id,
  };
}
// v0.12 devices accept only AV12 invites. The invite format is unchanged in v0.13 so
// mixed rooms keep playback, notes and drawings. Newer features are negotiated in-room.
export const INVITE = "AV12";
/** Reads the recording length an invite was made for, or undefined if invalid. */
export function inviteDuration(code: string) {
  const lan = parseLobby(code);
  if (lan) return lan.duration;
  const [version, duration, offer] = code.trim().split(".");
  if (
    (version !== "AV12" && version !== "AV13") ||
    !offer ||
    !Number.isFinite(+duration) ||
    +duration <= 0
  )
    return;
  return +duration;
}
const SLOTS: PeerId[] = ["p1", "p2", "p3", "p4", "p5", "p6", "p7"];

export class Room {
  profile = readProfile(localStorage);
  peers = new Map<PeerSync, string>();
  ids = new Map<PeerSync, PeerId>();
  caps = new Map<PeerSync, { v: number; transfer: boolean }>();
  pending?: PeerSync;
  connecting = false;
  lobby?: Lobby;
  private joining?: AbortController;
  automatic = false;
  private deadline?: ReturnType<typeof setTimeout>;
  private stopTimer() {
    if (this.deadline !== undefined) clearTimeout(this.deadline);
    this.joining?.abort();
    this.joining = undefined;
    this.lobby?.stop();
    this.lobby = undefined;
    this.automatic = false;
    this.connecting = false;
  }
  private watch(p: PeerSync, ms: number) {
    if (this.deadline !== undefined) clearTimeout(this.deadline);
    this.connecting = true;
    this.deadline = setTimeout(() => {
      if (this.pending !== p) return;
      this.cancel();
      this.fail(
        "Connection timed out. Create a fresh invite. A VPN, router or firewall may be blocking direct WebRTC.",
      );
    }, ms);
  }
  role?: "organizer" | "member";
  online: string[] = [];
  /** Members: peers advertised by the organizer (absent from v0.12 organizers). */
  roster: PeerInfo[] = [];
  self?: PeerId;
  invite = "";
  answer = "";
  error = "";
  hub = new Hub((id) => this.capable(id));
  transfers: Transfers;
  changed = () => {};
  receive = (_m: SyncMessage) => {};
  state = (): Extract<SyncMessage, { type: "state" }> => ({
    type: "state",
    playing: false,
    t: 0,
  });
  duration = () => 0;
  /** Organizer: lets members without the recording stream or download it. */
  shareMain = false;
  mainPath = (): string | undefined => undefined;
  capture = (): MediaStream | undefined => undefined;
  private prepared?: Promise<Prepared>;
  /** Member without the recording: chosen mode, invite length and progress. */
  need?: Need;
  fallback = 0;
  folder?: string;
  main?: MainInfo;
  stream?: MediaStream;
  last?: Extract<SyncMessage, { type: "state" }> & { at: number };
  onMainReady = (_path: string) => {};
  private delivered = false;
  constructor(store: Store) {
    this.transfers = new Transfers(
      {
        self: () => (this.role === "organizer" ? "p0" : this.self),
        send: (m) => this.xferOut(m),
        frame: (to, bytes) => this.frameOut(to, bytes),
        name: (id) => this.nameOf(id),
      },
      store,
    );
    this.transfers.changed = () => {
      this.checkMain();
      this.changed();
    };
    this.transfers.onOffer = (i) => {
      const m = this.main;
      if (
        this.role === "member" &&
        this.need === "download" &&
        this.folder &&
        i.peer === "p0" &&
        m?.sha256 === i.sha256
      )
        void this.transfers.accept(i.id, this.folder);
    };
  }
  private checkMain() {
    const m = this.main;
    if (!m?.sha256 || this.delivered || this.need !== "download") return;
    const done = this.transfers
      .list()
      .find(
        (i) =>
          i.dir === "in" &&
          i.sha256 === m.sha256 &&
          (i.state === "done" || i.state === "have") &&
          i.path,
      );
    if (!done) return;
    this.delivered = true;
    this.onMainReady(done.path!);
  }
  /** Member: the downloaded recording is open locally, so stop the live stream. */
  mainReady() {
    this.need = undefined;
    this.stream = undefined;
    this.fallback = 0;
    this.advertise();
  }
  setShareMain(on: boolean) {
    this.shareMain = on;
    if (!on) {
      this.wantsMain.clear();
      for (const p of this.peers.keys()) {
        if (p.streaming)
          void p
            .stopStream()
            .then((desc) => desc && this.transmit(p, { type: "sdp", desc }))
            .catch((e) => this.fail(e));
      }
    }
    if (on && !this.transfers.enabled) this.setTransfers(true);
    else this.changed();
  }
  private wantsMain = new Set<PeerSync>();
  /** Offers the main recording once the member's binary channel is ready. */
  private async offerMain(p: PeerSync) {
    const id = this.ids.get(p);
    if (!id || !this.wantsMain.has(p) || !this.prepared || !this.capable(id))
      return;
    this.wantsMain.delete(p);
    const prep = await this.prepared;
    const open = this.transfers
      .list()
      .some(
        (i) =>
          i.dir === "out" &&
          i.peer === id &&
          i.sha256 === prep.sha256 &&
          !["failed", "cancelled", "declined"].includes(i.state),
      );
    if (!open) await this.transfers.offer(id, prep);
  }
  private async serveMain(p: PeerSync, need: Need) {
    const id = this.ids.get(p);
    const path = this.mainPath();
    if (!this.shareMain || !path || !id) {
      this.transmit(p, { type: "main", stream: false, download: false });
      return;
    }
    // Stream setup never waits for a multi-gigabyte SHA-256 pass. A capture
    // failure must not prevent the independent download path from working.
    let streaming = p.streaming;
    try {
      const media = this.capture();
      if (media?.getVideoTracks().length && !p.streaming) {
        const offer = await p.startStream(media);
        if (offer) this.transmit(p, { type: "sdp", desc: offer });
      }
      streaming = p.streaming;
    } catch {
      this.fail("Could not capture the player. Download is still available.");
    }
    if (!this.shareMain || this.ids.get(p) !== id) return;
    if (need === "stream") {
      this.transmit(p, { type: "main", stream: streaming, download: false });
      return;
    }
    try {
      this.prepared ??= this.transfers.store.prepare(path).then((x) => {
        this.transfers.track(x.token);
        return x;
      });
      const prep = await this.prepared;
      if (!this.shareMain || this.ids.get(p) !== id || !this.transfers.enabled)
        return;
      this.transmit(p, {
        type: "main",
        stream: streaming,
        download: true,
        name: prep.name,
        size: prep.size,
        sha256: prep.sha256,
      });
      this.wantsMain.add(p);
      await this.offerMain(p);
    } catch (e) {
      if (this.ids.get(p) !== id) return;
      this.prepared = undefined;
      this.transmit(p, { type: "main", stream: streaming, download: false });
      this.fail(e);
    }
  }
  get team() {
    return this.profile.teams.find((t) => t.id === this.profile.selected);
  }
  save(p: Profile) {
    localStorage.setItem(key, JSON.stringify(p));
    this.profile = p;
    this.changed();
  }
  fail(e: unknown) {
    this.error = String(e);
    this.changed();
  }
  private transmit(p: PeerSync, m: SyncMessage) {
    try {
      p.send(m);
    } catch (e) {
      this.fail(e);
    }
  }
  private byId(id: PeerId) {
    for (const [p, x] of this.ids) if (x === id) return p;
  }
  nameOf(id: PeerId) {
    if (this.role === "organizer") {
      if (id === "p0") return this.profile.name;
      const p = this.byId(id);
      return (p && this.peers.get(p)) || id;
    }
    return this.roster.find((r) => r.id === id)?.name ?? id;
  }
  /** Peers that can exchange recordings with this device right now. */
  targets(): PeerInfo[] {
    if (!this.transfers.enabled) return [];
    const me = this.role === "organizer" ? "p0" : this.self;
    return this.peerList().filter((p) => p.transfer && p.id !== me);
  }
  peerList(): PeerInfo[] {
    if (this.role !== "organizer") return this.roster;
    const list: PeerInfo[] = [
      { id: "p0", name: this.profile.name, transfer: this.transfers.enabled },
    ];
    for (const [p, id] of this.ids)
      if (this.peers.get(p))
        list.push({ id, name: this.peers.get(p)!, transfer: this.capable(id) });
    return list;
  }
  private capable(id: PeerId) {
    if (id === "p0") return this.transfers.enabled;
    const p = this.byId(id);
    return !!p && !!this.caps.get(p)?.transfer && p.filesReady;
  }
  private presence() {
    if (this.role !== "organizer" || !this.team) return;
    this.online = [this.profile.name, ...this.peers.values()].filter(Boolean);
    this.send({
      type: "room",
      team: this.team,
      online: this.online,
      peers: this.peerList(),
    });
    this.changed();
  }
  /** Announce this device's transfer setting. Called on connect and when toggled. */
  advertise() {
    if (this.role === "organizer") {
      for (const [p, id] of this.ids)
        if (this.caps.has(p))
          this.transmit(p, {
            type: "caps",
            v: PROTOCOL,
            transfer: this.transfers.enabled,
            you: id,
          });
      this.presence();
    } else
      for (const p of this.peers.keys())
        this.transmit(p, {
          type: "caps",
          v: PROTOCOL,
          transfer: this.transfers.enabled,
          ...(this.need ? { need: this.need } : {}),
        });
    this.changed();
  }
  setTransfers(on: boolean) {
    this.transfers.enabled = on;
    if (!on && this.shareMain) this.setShareMain(false);
    if (!on)
      for (const i of this.transfers.list()) {
        if (i.state === "offered") this.transfers.decline(i.id);
        else void this.transfers.cancel(i.id);
      }
    this.advertise();
  }
  send(m: SyncMessage, except?: PeerSync) {
    for (const p of this.peers.keys()) if (p !== except) this.transmit(p, m);
  }
  private deliver(list: { to: PeerId; m: Xfer }[]) {
    for (const { to, m } of list) {
      if (to === "p0") this.transfers.control(m);
      else {
        const p = this.byId(to);
        if (p) this.transmit(p, m);
      }
    }
  }
  private xferOut(m: Xfer) {
    if (this.role === "organizer") this.deliver(this.hub.route("p0", m));
    else for (const p of this.peers.keys()) this.transmit(p, m);
  }
  private async frameOut(to: PeerId, bytes: Uint8Array) {
    if (this.role === "organizer") {
      const p = this.byId(to);
      if (!p) throw Error("Recipient left the room");
      if (this.hub.frame("p0", bytes) !== to)
        throw Error("Transfer route closed");
      return p.sendFrame(bytes);
    }
    const p = this.peers.keys().next().value;
    if (!p) throw Error("Room closed");
    return p.sendFrame(bytes);
  }
  private binary(p: PeerSync, bytes: Uint8Array) {
    if (this.role !== "organizer") return this.transfers.binary(bytes);
    const from = this.ids.get(p);
    const to = from && this.hub.frame(from, bytes);
    if (!to) return;
    if (to === "p0") return this.transfers.binary(bytes);
    // Relay without storing. The sender's window bounds what can be buffered here.
    this.byId(to)
      ?.sendFrame(bytes)
      .catch(() => {});
  }
  private inbound(p: PeerSync, m: SyncMessage) {
    if (!this.peers.has(p)) return;
    if (this.role === "organizer") {
      if (m.type === "room") return;
      if (m.type === "hello") {
        this.peers.set(p, m.name);
        if (!this.ids.has(p)) {
          const used = new Set(this.ids.values());
          const slot = SLOTS.find((s) => !used.has(s));
          if (slot) this.ids.set(p, slot);
        }
        this.presence();
        this.transmit(p, this.state());
        return;
      }
      if (m.type === "caps") {
        this.caps.set(p, { v: m.v, transfer: m.transfer });
        const id = this.ids.get(p);
        if (id)
          this.transmit(p, {
            type: "caps",
            v: PROTOCOL,
            transfer: this.transfers.enabled,
            you: id,
          });
        p.openFiles();
        if (!m.transfer && id) this.deliver(this.hub.drop(id));
        this.presence();
        if (m.need) void this.serveMain(p, m.need);
        else {
          this.wantsMain.delete(p);
          if (p.streaming)
            void p
              .stopStream()
              .then((desc) => desc && this.transmit(p, { type: "sdp", desc }));
        }
        return;
      }
      if (m.type === "sdp") {
        if (m.desc.type === "answer")
          p.applyRemote(m.desc).catch((e) => this.fail(e));
        return;
      }
      if (m.type === "main") return;
      if (!this.peers.get(p)) return;
      if (m.type === "xfer") {
        const id = this.ids.get(p);
        if (id) this.deliver(this.hub.route(id, m));
        return;
      }
      if (m.type === "draw") m.sender = this.ids.get(p);
      if (m.type === "comment") m.comment.author = this.peers.get(p);
    } else {
      if (m.type === "hello") return;
      if (m.type === "caps") {
        this.self = m.you;
        this.changed();
        return;
      }
      if (m.type === "xfer") return this.transfers.control(m);
      if (m.type === "main") {
        this.main = m;
        if (!m.download && (this.need === "download" || !m.stream))
          this.fail(
            "Recording unavailable. Confirm the organizer enabled sharing and can play the video, then retry with a fresh invite.",
          );
        this.checkMain();
        this.changed();
        return;
      }
      if (m.type === "sdp") {
        if (m.desc.type === "offer")
          void p
            .applyRemote(m.desc)
            .then((desc) => desc && this.transmit(p, { type: "sdp", desc }))
            .catch((e) => this.fail(e));
        return;
      }
      if (m.type === "state") this.last = { ...m, at: performance.now() };
      if (m.type === "room") {
        this.online = m.online;
        this.roster = m.peers ?? [];
        try {
          this.save(withTeam(this.profile, m.team));
        } catch (e) {
          this.fail(e);
        }
        return;
      }
    }
    if ((m.type === "comment" ? m.comment.t : m.t) > this.duration() + 1)
      return;
    if (this.role === "organizer")
      this.send(m, m.type === "state" ? undefined : p);
    this.receive(m);
  }
  private make() {
    if (!this.duration())
      throw Error("Open the same video on every device first.");
    if (this.pending || this.peers.size >= 7)
      throw Error("Finish the current invite or leave a slot open.");
    this.error = "";
    const p = new PeerSync(
      (status) => {
        if (this.pending !== p && !this.peers.has(p)) return;
        if (this.pending === p) {
          this.stopTimer();
          this.pending = undefined;
          this.invite = this.answer = "";
        }
        if (status === "Connected") {
          this.peers.set(p, "");
          if (this.role === "member") {
            const greet = () => {
              this.transmit(p, { type: "hello", name: this.profile.name });
              this.transmit(p, {
                type: "caps",
                v: PROTOCOL,
                transfer: this.transfers.enabled,
                ...(this.need ? { need: this.need } : {}),
              });
            };
            greet();
            // Repeat the greeting if the organizer has not answered. Both messages are
            // idempotent, and a v0.12 organizer still answers the first with the roster.
            let tries = 0;
            const retry = setInterval(() => {
              if (!this.peers.has(p) || this.online.length)
                clearInterval(retry);
              else if (++tries > 5) {
                clearInterval(retry);
                this.close();
                this.fail(
                  "Connected, but no roster arrived. Check both app versions and create a fresh invite.",
                );
              } else greet();
            }, 3000);
          }
        } else {
          const joined = this.peers.has(p);
          const id = this.ids.get(p);
          this.wantsMain.delete(p);
          this.peers.delete(p);
          this.ids.delete(p);
          this.caps.delete(p);
          p.close();
          if (this.role === "organizer" && id) {
            this.deliver(this.hub.drop(id));
            this.transfers.dropped(id);
          }
          if (!this.peers.size && !this.pending) this.close();
          else this.presence();
          this.error = joined
            ? "A teammate disconnected. Use a fresh invite to reconnect."
            : "Direct connection failed. Generate a new invite. Check guest Wi-Fi isolation, VPN routing or firewall restrictions on both devices.";
        }
        this.changed();
      },
      (m) => this.inbound(p, m),
    );
    p.onBinary = (b) => this.binary(p, b);
    p.onFiles = () => {
      this.presence();
      void this.offerMain(p).catch((e) => this.fail(e));
    };
    p.onTrack = (stream) => {
      if (this.role !== "member" || !this.need) return;
      this.stream = stream;
      this.changed();
    };
    this.pending = p;
    return p;
  }
  async offer(lan?: string) {
    if (!this.team || this.role === "member") throw Error("Save a team first.");
    const p = this.make();
    this.role = "organizer";
    this.changed();
    try {
      const code = await p.createInvite(lan === "internet" ? undefined : lan);
      if (this.pending !== p) return;
      if (lan) {
        const lobby = (this.lobby = new Lobby());
        this.automatic = true;
        const invite = await lobby.start(
          lan,
          this.duration(),
          this.shareMain,
          code,
          (answer) => {
            if (this.pending !== p) return;
            this.invite = "";
            void this.connect(answer).catch((e) => {
              if (this.pending === p) {
                this.cancel();
                this.fail(e);
              }
            });
          },
          (reason) => {
            if (this.pending === p) {
              this.cancel();
              this.fail(reason || "Invite expired. Create a fresh invite.");
            }
          },
        );
        if (this.pending === p) this.invite = invite;
      } else
        this.invite = INVITE + "." + Math.round(this.duration()) + "." + code;
    } catch (e) {
      if (this.pending === p) this.cancel();
      throw e;
    }
    this.changed();
  }
  /**
   * Joins with the same local recording, or without it by choosing to stream or
   * download it from the organizer (`folder` is required for downloads).
   */
  async join(code: string, need?: Need, folder?: string, lan?: string) {
    const auto = parseLobby(code);
    if (auto && need && !auto.sharing)
      throw Error(
        "Ask the organizer to enable sharing and create a new invite.",
      );
    const [version, duration, offer] = auto
      ? [INVITE, String(auto.duration), "auto"]
      : code.trim().split(".");
    if (
      this.role ||
      (version !== "AV12" && version !== "AV13") ||
      !offer ||
      !Number.isFinite(+duration) ||
      +duration <= 0
    )
      throw Error("Paste a new room invite.");
    if (need) {
      if (need === "download" && !folder)
        throw Error("Choose a folder for the recording.");
      this.need = need;
      this.folder = folder;
      this.fallback = +duration;
      this.delivered = false;
      if (need === "download") this.transfers.enabled = true;
    } else if (Math.abs(+duration - this.duration()) > 1)
      throw Error(
        "Different video length. Open the same recording, or stream or download it instead.",
      );
    let p: PeerSync;
    try {
      p = this.make();
    } catch (e) {
      this.need = undefined;
      this.fallback = 0;
      throw e;
    }
    this.role = "member";
    this.changed();
    try {
      this.automatic = !!auto;
      this.changed();
      const remote = auto
        ? await fetchLobby(auto, (this.joining = new AbortController()))
        : undefined;
      try {
        if (this.pending !== p) return;
        const answer = await p.acceptInvite(remote?.offer ?? offer, lan);
        if (this.pending === p) {
          if (remote) {
            this.watch(p, 35000);
            await remote.reply(answer);
          } else {
            this.answer = answer;
            this.watch(p, 90000);
          }
        }
      } finally {
        remote?.stop();
      }
    } catch (e) {
      if (this.pending === p) this.cancel();
      throw e;
    }
    this.changed();
  }
  async connect(code: string) {
    if (!this.pending || this.role !== "organizer")
      throw Error("Create an invite first.");
    const p = this.pending;
    await p.acceptAnswer(code.trim());
    if (this.pending === p) {
      this.watch(p, 35000);
      this.changed();
    }
  }
  cancel() {
    this.stopTimer();
    const p = this.pending;
    this.pending = undefined;
    this.invite = this.answer = "";
    p?.close();
    if (!this.peers.size) this.close();
    this.changed();
  }
  close() {
    this.stopTimer();
    this.wantsMain.clear();
    const peers = [...this.peers.keys()];
    if (this.pending) peers.push(this.pending);
    this.pending = undefined;
    this.invite = this.answer = this.error = "";
    this.peers.clear();
    this.ids.clear();
    this.caps.clear();
    this.hub.routes.clear();
    this.transfers.dropped();
    this.online = [];
    this.roster = [];
    this.self = undefined;
    this.role = undefined;
    this.need = this.folder = this.main = this.stream = this.last = undefined;
    this.fallback = 0;
    this.prepared = undefined;
    this.shareMain = false;
    for (const p of peers) p.close();
    this.changed();
  }
}
