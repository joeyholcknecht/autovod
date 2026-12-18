import { PeerSync, validTeam, type Team, type SyncMessage } from "./sync.mts";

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

export class Room {
  profile = readProfile(localStorage);
  peers = new Map<PeerSync, string>();
  pending?: PeerSync;
  role?: "organizer" | "member";
  online: string[] = [];
  invite = "";
  answer = "";
  error = "";
  changed = () => {};
  receive = (_m: SyncMessage) => {};
  state = (): Extract<SyncMessage, { type: "state" }> => ({
    type: "state",
    playing: false,
    t: 0,
  });
  duration = () => 0;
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
  private presence() {
    if (this.role !== "organizer" || !this.team) return;
    this.online = [this.profile.name, ...this.peers.values()].filter(Boolean);
    this.send({ type: "room", team: this.team, online: this.online });
    this.changed();
  }
  send(m: SyncMessage, except?: PeerSync) {
    for (const p of this.peers.keys()) if (p !== except) this.transmit(p, m);
  }
  private inbound(p: PeerSync, m: SyncMessage) {
    if (!this.peers.has(p)) return;
    if (this.role === "organizer") {
      if (m.type === "room") return;
      if (m.type === "hello") {
        this.peers.set(p, m.name);
        this.presence();
        this.transmit(p, this.state());
        return;
      }
      if (!this.peers.get(p)) return;
      if (m.type === "comment") m.comment.author = this.peers.get(p);
    } else {
      if (m.type === "hello") return;
      if (m.type === "room") {
        this.online = m.online;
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
          if (this.role === "member")
            this.transmit(p, { type: "hello", name: this.profile.name });
        } else {
          this.peers.delete(p);
          p.close();
          if (!this.peers.size && !this.pending) this.close();
          else this.presence();
        }
        this.changed();
      },
      (m) => this.inbound(p, m),
    );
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
        this.invite = "AV12." + Math.round(this.duration()) + "." + code;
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
      version !== "AV12" ||
      !offer ||
      !Number.isFinite(+duration)
    )
      throw Error("Paste a new v0.12 invite.");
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
    this.online = [];
    this.role = undefined;
    for (const p of peers) p.close();
    this.changed();
  }
}
