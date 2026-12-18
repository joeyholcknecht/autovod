import { PeerSync, validTeam, type Team, type SyncMessage } from "./sync.mts";
import {
  Hub,
  PROTOCOL,
  Transfers,
  type PeerId,
  type PeerInfo,
  type Store,
  type Xfer,
} from "./transfer.mts";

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
const SLOTS: PeerId[] = ["p1", "p2", "p3", "p4", "p5", "p6", "p7"];

export class Room {
  profile = readProfile(localStorage);
  peers = new Map<PeerSync, string>();
  ids = new Map<PeerSync, PeerId>();
  caps = new Map<PeerSync, { v: number; transfer: boolean }>();
  pending?: PeerSync;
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
    this.transfers.changed = () => this.changed();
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
        });
    this.changed();
  }
  setTransfers(on: boolean) {
    this.transfers.enabled = on;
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
        return;
      }
      if (!this.peers.get(p)) return;
      if (m.type === "xfer") {
        const id = this.ids.get(p);
        if (id) this.deliver(this.hub.route(id, m));
        return;
      }
      if (m.type === "comment") m.comment.author = this.peers.get(p);
    } else {
      if (m.type === "hello") return;
      if (m.type === "caps") {
        this.self = m.you;
        this.changed();
        return;
      }
      if (m.type === "xfer") return this.transfers.control(m);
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
          this.pending = undefined;
          this.invite = this.answer = "";
        }
        if (status === "Connected") {
          this.peers.set(p, "");
          if (this.role === "member") {
            this.transmit(p, { type: "hello", name: this.profile.name });
            this.transmit(p, {
              type: "caps",
              v: PROTOCOL,
              transfer: this.transfers.enabled,
            });
          }
        } else {
          const id = this.ids.get(p);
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
        }
        this.changed();
      },
      (m) => this.inbound(p, m),
    );
    p.onBinary = (b) => this.binary(p, b);
    p.onFiles = () => this.presence();
    this.pending = p;
    return p;
  }
  async offer() {
    if (!this.team || this.role === "member") throw Error("Save a team first.");
    const p = this.make();
    this.role = "organizer";
    this.changed();
    try {
      const code = await p.createInvite();
      if (this.pending === p)
        this.invite = INVITE + "." + Math.round(this.duration()) + "." + code;
    } catch (e) {
      if (this.pending === p) this.cancel();
      throw e;
    }
    this.changed();
  }
  async join(code: string) {
    const [version, duration, offer] = code.trim().split(".");
    if (
      this.role ||
      (version !== "AV12" && version !== "AV13") ||
      !offer ||
      !Number.isFinite(+duration)
    )
      throw Error("Paste a new room invite.");
    if (Math.abs(+duration - this.duration()) > 1)
      throw Error("Different video length. Open the same recording.");
    const p = this.make();
    this.role = "member";
    this.changed();
    try {
      const answer = await p.acceptInvite(offer);
      if (this.pending === p) this.answer = answer;
    } catch (e) {
      if (this.pending === p) this.cancel();
      throw e;
    }
    this.changed();
  }
  async connect(code: string) {
    if (!this.pending || this.role !== "organizer")
      throw Error("Create an invite first.");
    await this.pending.acceptAnswer(code.trim());
  }
  cancel() {
    const p = this.pending;
    this.pending = undefined;
    this.invite = this.answer = "";
    p?.close();
    if (!this.peers.size) this.close();
    this.changed();
  }
  close() {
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
    for (const p of peers) p.close();
    this.changed();
  }
}
