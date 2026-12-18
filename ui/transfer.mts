// Opt-in recording transfer between room members.
//
// Control messages travel on the existing JSON channel. Chunks travel on a separate
// binary channel so playback, notes and drawings stay responsive. The organizer
// relays both but never stores relayed chunks. Every chunk carries a SHA-256 digest
// that the receiving device's native layer checks before writing, and the finished
// file is verified against the announced SHA-256 before it gets a new, unused name.

export const PROTOCOL = 13;
export const CHUNK = 64 * 1024;
export const HEADER = 56;
export const WINDOW = 32; // unacknowledged chunks in flight (2 MiB)
export const ACK_EVERY = 8;
export const MAX_SIZE = 64 * 1024 ** 3;
export const MAX_RETRIES = 5;
export const OFFER_TTL = 120_000;
export const OFFERS_PER_MINUTE = 6;
export const OPEN_OFFERS = 3;
const VIDEO = ["mp4", "mov", "webm", "mkv", "m4v"];

export type PeerId = string; // "p0" organizer, "p1".."p7" members
export type Reason =
  | "declined"
  | "disabled"
  | "unavailable"
  | "rate"
  | "busy"
  | "space"
  | "expired"
  | "link"
  | "verify"
  | "error"
  | "cancelled";
const REASONS: Reason[] = [
  "declined",
  "disabled",
  "unavailable",
  "rate",
  "busy",
  "space",
  "expired",
  "link",
  "verify",
  "error",
  "cancelled",
];
export type Xfer =
  | {
      type: "xfer";
      op: "offer";
      id: string;
      from?: PeerId;
      to: PeerId;
      name: string;
      size: number;
      sha256: string;
    }
  | {
      type: "xfer";
      op: "accept" | "ack" | "resume";
      id: string;
      from?: PeerId;
      to?: PeerId;
      next: number;
    }
  | {
      type: "xfer";
      op: "have" | "cancel";
      id: string;
      from?: PeerId;
      to?: PeerId;
    }
  | {
      type: "xfer";
      op: "decline";
      id: string;
      from?: PeerId;
      to?: PeerId;
      reason: Reason;
    }
  | {
      type: "xfer";
      op: "done";
      id: string;
      from?: PeerId;
      to?: PeerId;
      ok: boolean;
      reason?: Reason;
    };
type DOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Body = DOmit<Xfer, "type" | "id" | "to" | "from">;
export type Need = "stream" | "download";
export type Caps = {
  type: "caps";
  v: number;
  transfer: boolean;
  you?: PeerId;
  /** A member without the main recording asks to stream or download it. */
  need?: Need;
};
/** Organizer's answer about the main recording for members without it. */
export type MainInfo = {
  type: "main";
  stream: boolean;
  download: boolean;
  name?: string;
  size?: number;
  sha256?: string;
};
export function parseMain(m: any): MainInfo | undefined {
  if (
    m?.type !== "main" ||
    typeof m.stream !== "boolean" ||
    typeof m.download !== "boolean"
  )
    return;
  if (!m.download) return { type: "main", stream: m.stream, download: false };
  const name = sanitizeName(m.name);
  if (
    !name ||
    name !== m.name ||
    !count(m.size) ||
    m.size < 1 ||
    m.size > MAX_SIZE ||
    !sha(m.sha256)
  )
    return;
  return {
    type: "main",
    stream: m.stream,
    download: true,
    name,
    size: m.size,
    sha256: m.sha256,
  };
}

export type PeerInfo = { id: PeerId; name: string; transfer: boolean };

/** Timers that never keep a test process alive. */
function later(fn: () => void, ms: number) {
  const t = setTimeout(fn, ms) as unknown as { unref?: () => void };
  t.unref?.();
  return t as unknown as ReturnType<typeof setTimeout>;
}
export const chunkCount = (size: number) => Math.ceil(size / CHUNK);
const peerId = (x: unknown): x is PeerId =>
  typeof x === "string" && /^p[0-7]$/.test(x);
const hexId = (x: unknown): x is string =>
  typeof x === "string" && /^[0-9a-f]{32}$/.test(x);
const sha = (x: unknown): x is string =>
  typeof x === "string" && /^[0-9a-f]{64}$/.test(x);
const count = (x: unknown): x is number =>
  Number.isSafeInteger(x) && (x as number) >= 0;

/** Mirror of the native sanitizer, used to display and validate offered names. */
export function sanitizeName(raw: string): string | undefined {
  if (typeof raw !== "string" || raw.length > 400) return;
  const base = raw.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, "")
    .trim()
    .replace(/[. ]+$/, "");
  const dot = cleaned.lastIndexOf(".");
  if (dot < 0) return;
  const ext = cleaned.slice(dot + 1).toLowerCase();
  if (!VIDEO.includes(ext)) return;
  const stem = Array.from(
    cleaned
      .slice(0, dot)
      .trim()
      .replace(/[. ]+$/, ""),
  )
    .slice(0, 100)
    .join("")
    .replace(/[. ]+$/, "");
  const head = stem.split(".")[0].toUpperCase();
  if (
    !stem ||
    stem.startsWith(".") ||
    /^(CON|PRN|AUX|NUL)$/.test(head) ||
    /^(COM|LPT)[0-9]$/.test(head)
  )
    return;
  return `${stem}.${ext}`;
}

export function parseCaps(m: any): Caps | undefined {
  if (
    m?.type !== "caps" ||
    !count(m.v) ||
    m.v < PROTOCOL ||
    typeof m.transfer !== "boolean"
  )
    return;
  if (m.you !== undefined && !peerId(m.you)) return;
  if (m.need !== undefined && m.need !== "stream" && m.need !== "download")
    return;
  return {
    type: "caps",
    v: m.v,
    transfer: m.transfer,
    you: m.you,
    ...(m.need ? { need: m.need } : {}),
  };
}
export function parsePeers(x: unknown): PeerInfo[] | undefined {
  if (!Array.isArray(x) || x.length > 8) return;
  const out: PeerInfo[] = [];
  for (const p of x) {
    if (
      !peerId(p?.id) ||
      typeof p.name !== "string" ||
      p.name.length > 40 ||
      typeof p.transfer !== "boolean"
    )
      return;
    out.push({ id: p.id, name: p.name, transfer: p.transfer });
  }
  return out;
}
export function parseXfer(m: any): Xfer | undefined {
  if (m?.type !== "xfer" || !hexId(m.id)) return;
  const route = {
    ...(peerId(m.from) ? { from: m.from } : {}),
    ...(peerId(m.to) ? { to: m.to } : {}),
  };
  if (
    (m.from !== undefined && !route.from) ||
    (m.to !== undefined && !route.to)
  )
    return;
  const base = { type: "xfer" as const, id: m.id as string, ...route };
  switch (m.op) {
    case "offer": {
      const name = sanitizeName(m.name);
      if (
        !route.to ||
        !name ||
        name !== m.name ||
        !count(m.size) ||
        m.size < 1 ||
        m.size > MAX_SIZE ||
        !sha(m.sha256)
      )
        return;
      return {
        ...base,
        op: "offer",
        to: route.to,
        name,
        size: m.size,
        sha256: m.sha256,
      };
    }
    case "accept":
    case "ack":
    case "resume":
      return count(m.next) && m.next <= chunkCount(MAX_SIZE)
        ? { ...base, op: m.op, next: m.next }
        : undefined;
    case "have":
    case "cancel":
      return { ...base, op: m.op };
    case "decline":
      return REASONS.includes(m.reason)
        ? { ...base, op: "decline", reason: m.reason }
        : undefined;
    case "done":
      if (
        typeof m.ok !== "boolean" ||
        (m.reason !== undefined && !REASONS.includes(m.reason))
      )
        return;
      return {
        ...base,
        op: "done",
        ok: m.ok,
        ...(m.reason ? { reason: m.reason } : {}),
      };
  }
}

/** Reads the routing fields of a binary chunk frame without trusting its payload. */
export function frameHeader(
  bytes: Uint8Array,
): { id: string; index: number } | undefined {
  if (bytes.byteLength < HEADER || bytes.byteLength > HEADER + CHUNK) return;
  if (
    bytes[0] !== 0x41 ||
    bytes[1] !== 0x56 ||
    bytes[2] !== 0x46 ||
    bytes[3] !== 0x31
  )
    return;
  let id = "";
  for (let i = 4; i < 20; i++) id += bytes[i].toString(16).padStart(2, "0");
  const index = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).getUint32(20, true);
  return { id, index };
}
/** Builds a frame with a SHA-256 payload digest. The desktop builds frames natively. */
export async function encodeFrame(
  id: string,
  index: number,
  payload: Uint8Array,
) {
  const out = new Uint8Array(HEADER + payload.byteLength);
  out.set([0x41, 0x56, 0x46, 0x31]);
  for (let i = 0; i < 16; i++)
    out[4 + i] = parseInt(id.slice(i * 2, i * 2 + 2), 16);
  new DataView(out.buffer).setUint32(20, index, true);
  out.set(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", payload as Uint8Array<ArrayBuffer>),
    ),
    24,
  );
  out.set(payload, HEADER);
  return out;
}
export function newId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** Simple token bucket in bytes per second. Zero disables the cap. */
export class RateLimit {
  private tokens = 0;
  private last = 0;
  bytesPerSecond: number;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;
  constructor(
    bytesPerSecond: number,
    now: () => number = () => Date.now(),
    sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((r) => setTimeout(r, ms)),
  ) {
    this.bytesPerSecond = bytesPerSecond;
    this.now = now;
    this.sleep = sleep;
  }
  async take(bytes: number) {
    if (!this.bytesPerSecond) return;
    const t = this.now();
    this.tokens = Math.min(
      this.bytesPerSecond,
      this.tokens + ((t - this.last) / 1000) * this.bytesPerSecond,
    );
    this.last = t;
    this.tokens -= bytes;
    if (this.tokens < 0)
      await this.sleep((-this.tokens / this.bytesPerSecond) * 1000);
  }
}

/** Organizer-side routing. Routes exist only between two transfer-capable peers. */
export class Hub {
  routes = new Map<string, { from: PeerId; to: PeerId }>();
  private history = new Map<PeerId, number[]>();
  capable: (id: PeerId) => boolean;
  private now: () => number;
  constructor(
    capable: (id: PeerId) => boolean,
    now: () => number = () => Date.now(),
  ) {
    this.capable = capable;
    this.now = now;
  }
  /** Returns deliveries for a control message sent by `from`. */
  route(from: PeerId, m: Xfer): { to: PeerId; m: Xfer }[] {
    if (m.op === "offer") {
      const reply = (reason: Reason) => [
        {
          to: from,
          m: {
            type: "xfer",
            op: "decline",
            id: m.id,
            from: m.to,
            to: from,
            reason,
          } as Xfer,
        },
      ];
      if (this.routes.has(m.id) || m.to === from) return [];
      if (!this.capable(from) || !this.capable(m.to))
        return reply("unavailable");
      const t = this.now();
      const recent = (this.history.get(from) ?? []).filter(
        (x) => t - x < 60_000,
      );
      const open = [...this.routes.values()].filter(
        (r) => r.from === from,
      ).length;
      if (recent.length >= OFFERS_PER_MINUTE || open >= OPEN_OFFERS)
        return reply("rate");
      this.history.set(from, [...recent, t]);
      this.routes.set(m.id, { from, to: m.to });
      return [{ to: m.to, m: { ...m, from } }];
    }
    const r = this.routes.get(m.id);
    if (!r || (from !== r.from && from !== r.to)) return [];
    const to = from === r.from ? r.to : r.from;
    if (
      m.op === "decline" ||
      m.op === "have" ||
      m.op === "cancel" ||
      m.op === "done"
    )
      this.routes.delete(m.id);
    return [{ to, m: { ...m, from, to } }];
  }
  /** Destination for a binary frame, only from the route's sender. */
  frame(from: PeerId, bytes: Uint8Array): PeerId | undefined {
    const h = frameHeader(bytes);
    const r = h && this.routes.get(h.id);
    return r && r.from === from ? r.to : undefined;
  }
  /** Ends routes through a departed peer and notifies the other side. */
  drop(peer: PeerId): { to: PeerId; m: Xfer }[] {
    const out: { to: PeerId; m: Xfer }[] = [];
    for (const [id, r] of this.routes) {
      if (r.from !== peer && r.to !== peer) continue;
      this.routes.delete(id);
      const to = r.from === peer ? r.to : r.from;
      out.push({
        to,
        m: {
          type: "xfer",
          op: "done",
          id,
          from: peer,
          to,
          ok: false,
          reason: "link",
        },
      });
    }
    return out;
  }
}

export type Prepared = {
  token: string;
  name: string;
  size: number;
  sha256: string;
};
export type Checked = {
  existing?: string | null;
  resume: number;
  free: number;
  need: number;
  name: string;
};
export interface Store {
  prepare(path: string): Promise<Prepared>;
  frame(token: string, id: string, index: number): Promise<Uint8Array>;
  release(token: string): Promise<void>;
  check(
    dir: string,
    name: string,
    size: number,
    sha256: string,
  ): Promise<Checked>;
  open(
    dir: string,
    id: string,
    name: string,
    size: number,
    sha256: string,
  ): Promise<number>;
  write(frame: Uint8Array): Promise<number>;
  finish(id: string): Promise<string>;
  abort(id: string, discard: boolean): Promise<void>;
}
export interface Wire {
  self(): PeerId | undefined;
  send(m: Xfer): void;
  /** Sends a frame toward `to`. Resolves when the binary channel has buffer room. */
  frame(to: PeerId, bytes: Uint8Array): Promise<void>;
  name(id: PeerId): string;
}

export type State =
  | "offered"
  | "waiting"
  | "sending"
  | "receiving"
  | "verifying"
  | "done"
  | "have"
  | "declined"
  | "failed"
  | "cancelled";
export type Item = {
  id: string;
  dir: "out" | "in";
  peer: PeerId;
  peerName: string;
  name: string;
  size: number;
  sha256: string;
  chunks: number;
  next: number;
  state: State;
  reason?: Reason;
  error?: string;
  path?: string;
  token?: string;
  folder?: string;
  started: number;
  updated: number;
  bytes: number; // bytes moved in this session (excludes resumed prefix)
  resumedFrom: number;
};
const terminal = (s: State) =>
  ["done", "have", "declined", "failed", "cancelled"].includes(s);
export const resumable = (i: Item) =>
  i.dir === "out" &&
  (i.state === "failed" || i.state === "cancelled") &&
  !!i.token;

export class Transfers {
  enabled = false;
  items = new Map<string, Item>();
  limit = new RateLimit(0);
  changed = () => {};
  /** Called for each new incoming offer, after validation and rate limits. */
  onOffer = (_i: Item) => {};
  private sent = new Map<string, number>();
  private acked = new Map<string, number>();
  private wake = new Map<string, () => void>();
  private queue = new Map<string, Promise<void>>();
  private retries = new Map<string, number>();
  private offersFrom = new Map<PeerId, number[]>();
  wire: Wire;
  store: Store;
  now: () => number;
  constructor(wire: Wire, store: Store, now: () => number = () => Date.now()) {
    this.wire = wire;
    this.store = store;
    this.now = now;
  }

  list() {
    return [...this.items.values()].sort((a, b) => b.started - a.started);
  }
  private update(i: Item, patch: Partial<Item>) {
    Object.assign(i, patch, { updated: this.now() });
    if (terminal(i.state)) this.wake.get(i.id)?.();
    this.changed();
  }
  private send(i: Item, m: Body) {
    this.wire.send({ type: "xfer", id: i.id, to: i.peer, ...m } as Xfer);
  }

  async offer(to: PeerId, p: Prepared) {
    if (!this.enabled) throw Error("Turn on recording transfers first.");
    const id = newId();
    const t = this.now();
    const i: Item = {
      id,
      dir: "out",
      peer: to,
      peerName: this.wire.name(to),
      name: p.name,
      size: p.size,
      sha256: p.sha256,
      chunks: chunkCount(p.size),
      next: 0,
      state: "waiting",
      token: p.token,
      started: t,
      updated: t,
      bytes: 0,
      resumedFrom: 0,
    };
    this.items.set(id, i);
    this.wire.send({
      type: "xfer",
      op: "offer",
      id,
      to,
      name: p.name,
      size: p.size,
      sha256: p.sha256,
    });
    this.changed();
    later(() => {
      if (i.state === "waiting") {
        this.send(i, { op: "cancel" });
        this.update(i, { state: "failed", reason: "expired" });
      }
    }, OFFER_TTL + 30_000);
    return id;
  }
  /** Offers a failed or cancelled send again. The recipient resumes from its partial file. */
  async retry(id: string, to?: PeerId) {
    const i = this.items.get(id);
    if (!i || !resumable(i)) throw Error("This transfer cannot be resumed.");
    this.items.delete(id);
    return this.offer(to ?? i.peer, {
      token: i.token!,
      name: i.name,
      size: i.size,
      sha256: i.sha256,
    });
  }

  async accept(id: string, folder: string) {
    const i = this.items.get(id);
    if (!i || i.dir !== "in" || i.state !== "offered") return;
    try {
      const c = await this.store.check(folder, i.name, i.size, i.sha256);
      if (i.state !== "offered") return;
      if (c.existing) {
        this.send(i, { op: "have" });
        this.update(i, { state: "have", path: c.existing, folder });
        return;
      }
      if (c.free < c.need) {
        this.send(i, { op: "decline", reason: "space" });
        this.update(i, { state: "failed", reason: "space", folder });
        return;
      }
      const next = await this.store.open(
        folder,
        i.id,
        i.name,
        i.size,
        i.sha256,
      );
      if (i.state !== "offered") {
        await this.store.abort(i.id, false);
        return;
      }
      this.send(i, { op: "accept", next });
      this.update(i, { state: "receiving", next, folder, resumedFrom: next });
    } catch (e) {
      this.send(i, { op: "decline", reason: "error" });
      this.update(i, { state: "failed", reason: "error", error: String(e) });
    }
  }
  decline(id: string) {
    const i = this.items.get(id);
    if (!i || i.dir !== "in" || i.state !== "offered") return;
    this.send(i, { op: "decline", reason: "declined" });
    this.update(i, { state: "declined", reason: "declined" });
  }
  async cancel(id: string, discard = false) {
    const i = this.items.get(id);
    if (!i) return;
    if (!terminal(i.state)) {
      this.send(i, { op: "cancel" });
      this.update(i, { state: "cancelled", reason: "cancelled" });
    }
    if (i.dir === "in") await this.store.abort(i.id, discard).catch(() => {});
  }
  /** Removes finished rows and releases sources no longer needed. */
  async clear() {
    for (const i of [...this.items.values()])
      if (terminal(i.state) && !resumable(i)) this.items.delete(i.id);
    await this.releaseUnused();
    this.changed();
  }
  private async releaseUnused() {
    const used = new Set(
      [...this.items.values()].map((i) => i.token).filter(Boolean),
    );
    for (const i of this.released)
      if (!used.has(i)) await this.store.release(i).catch(() => {});
    this.released = this.released.filter((t) => used.has(t));
  }
  private released: string[] = [];
  track(token: string) {
    this.released.push(token);
  }

  /** A link to `peer` was lost. Receivers keep partial files for a later resume. */
  dropped(peer?: PeerId) {
    for (const i of this.items.values()) {
      if (terminal(i.state) || (peer && i.peer !== peer)) continue;
      if (i.dir === "in") void this.store.abort(i.id, false).catch(() => {});
      this.update(i, { state: "failed", reason: "link" });
    }
  }

  control(m: Xfer) {
    const from = m.from;
    if (!from) return;
    if (m.op === "offer") return this.incoming(from, m);
    const i = this.items.get(m.id);
    if (!i || i.peer !== from) return;
    if (i.dir === "out") {
      if (m.op === "accept" && i.state === "waiting" && m.next <= i.chunks) {
        this.sent.set(i.id, m.next);
        this.acked.set(i.id, m.next);
        this.update(i, { state: "sending", next: m.next, resumedFrom: m.next });
        void this.pump(i);
      } else if (m.op === "ack" && i.state === "sending") {
        this.acked.set(i.id, Math.max(this.acked.get(i.id) ?? 0, m.next));
        this.update(i, { next: Math.max(i.next, m.next) });
        this.wake.get(i.id)?.();
      } else if (
        m.op === "resume" &&
        i.state === "sending" &&
        m.next <= (this.sent.get(i.id) ?? 0)
      ) {
        this.sent.set(i.id, m.next);
        this.acked.set(i.id, m.next);
        this.wake.get(i.id)?.();
      } else if (m.op === "have" && !terminal(i.state))
        this.update(i, { state: "have" });
      else if (m.op === "decline" && !terminal(i.state))
        this.update(i, { state: "declined", reason: m.reason });
      else if (m.op === "done" && !terminal(i.state))
        this.update(
          i,
          m.ok
            ? { state: "done", next: i.chunks }
            : { state: "failed", reason: m.reason ?? "error" },
        );
      else if (m.op === "cancel" && !terminal(i.state))
        this.update(i, { state: "cancelled", reason: "cancelled" });
    } else if ((m.op === "cancel" || m.op === "done") && !terminal(i.state)) {
      void this.store.abort(i.id, false).catch(() => {});
      this.update(i, {
        state: m.op === "cancel" ? "cancelled" : "failed",
        reason: m.op === "done" ? (m.reason ?? "link") : "cancelled",
      });
    }
  }

  private incoming(from: PeerId, m: Extract<Xfer, { op: "offer" }>) {
    const reply = (reason: Reason) =>
      this.wire.send({
        type: "xfer",
        op: "decline",
        id: m.id,
        to: from,
        reason,
      });
    if (this.items.has(m.id)) return;
    if (!this.enabled) return reply("disabled");
    const t = this.now();
    const recent = (this.offersFrom.get(from) ?? []).filter(
      (x) => t - x < 60_000,
    );
    const open = this.list().filter(
      (i) => i.dir === "in" && i.peer === from && i.state === "offered",
    ).length;
    if (recent.length >= OFFERS_PER_MINUTE || open >= OPEN_OFFERS)
      return reply("rate");
    this.offersFrom.set(from, [...recent, t]);
    if (
      this.list().some(
        (i) =>
          i.dir === "in" &&
          i.sha256 === m.sha256 &&
          ["offered", "receiving", "verifying"].includes(i.state),
      )
    )
      return reply("busy");
    const i: Item = {
      id: m.id,
      dir: "in",
      peer: from,
      peerName: this.wire.name(from),
      name: m.name,
      size: m.size,
      sha256: m.sha256,
      chunks: chunkCount(m.size),
      next: 0,
      state: "offered",
      started: t,
      updated: t,
      bytes: 0,
      resumedFrom: 0,
    };
    this.items.set(m.id, i);
    this.changed();
    this.onOffer(i);
    later(() => {
      if (i.state === "offered") {
        this.send(i, { op: "decline", reason: "expired" });
        this.update(i, { state: "declined", reason: "expired" });
      }
    }, OFFER_TTL);
  }

  /** Receiver: process frames strictly in arrival order. */
  binary(bytes: Uint8Array) {
    const h = frameHeader(bytes);
    const i = h && this.items.get(h.id);
    if (!h || !i || i.dir !== "in" || i.state !== "receiving") return;
    const run = (this.queue.get(i.id) ?? Promise.resolve()).then(() =>
      this.write(i, h.index, bytes),
    );
    this.queue.set(i.id, run);
  }
  private gaps = new Map<string, number>();
  private async write(i: Item, index: number, bytes: Uint8Array) {
    if (i.state !== "receiving") return;
    if (index !== i.next) {
      // A frame was lost or reordered. Ask the sender to rewind, at most every two seconds.
      const key = i.id + ":" + i.next;
      if (index > i.next && this.now() - (this.gaps.get(key) ?? 0) > 2000) {
        this.gaps.set(key, this.now());
        this.send(i, { op: "resume", next: i.next });
      }
      return;
    }
    try {
      const next = await this.store.write(bytes);
      if (i.state !== "receiving") return;
      i.bytes += bytes.byteLength - HEADER;
      this.update(i, { next });
      if (next === i.chunks) {
        this.send(i, { op: "ack", next });
        this.update(i, { state: "verifying" });
        try {
          const path = await this.store.finish(i.id);
          this.send(i, { op: "done", ok: true });
          this.update(i, { state: "done", path });
        } catch (e) {
          this.send(i, { op: "done", ok: false, reason: "verify" });
          this.update(i, {
            state: "failed",
            reason: "verify",
            error: String(e),
          });
        }
      } else if (next % ACK_EVERY === 0) this.send(i, { op: "ack", next });
    } catch (e) {
      if (i.state !== "receiving") return;
      const s = String(e);
      const corrupt = /corrupt:(\d+)/.exec(s);
      if (/order:\d+/.test(s)) return;
      const key = i.id + ":" + i.next;
      const tries = (this.retries.get(key) ?? 0) + 1;
      this.retries.set(key, tries);
      if (corrupt && tries <= MAX_RETRIES) {
        this.gaps.set(key, this.now());
        this.send(i, { op: "resume", next: i.next });
        return;
      }
      await this.store.abort(i.id, false).catch(() => {});
      this.send(i, {
        op: "done",
        ok: false,
        reason: corrupt ? "verify" : "error",
      });
      this.update(i, {
        state: "failed",
        reason: corrupt ? "verify" : "error",
        error: s,
      });
    }
  }

  /** Sender loop with a bounded window and optional rate cap. */
  private async pump(i: Item) {
    try {
      while (i.state === "sending") {
        const sent = this.sent.get(i.id) ?? 0;
        const acked = this.acked.get(i.id) ?? 0;
        if (sent >= i.chunks || sent - acked >= WINDOW) {
          const stalled = await new Promise<boolean>((r) => {
            const timer = later(() => r(true), 15_000);
            this.wake.set(i.id, () => {
              clearTimeout(timer);
              r(false);
            });
          });
          // No acknowledgement for 15 s: resend from the last confirmed chunk.
          if (
            stalled &&
            i.state === "sending" &&
            (this.acked.get(i.id) ?? 0) === acked
          )
            this.sent.set(i.id, acked);
          continue;
        }
        const frame = await this.store.frame(i.token!, i.id, sent);
        if (i.state !== "sending" || this.sent.get(i.id) !== sent) continue;
        await this.limit.take(frame.byteLength);
        await this.wire.frame(i.peer, frame);
        i.bytes += frame.byteLength - HEADER;
        this.sent.set(i.id, sent + 1);
      }
    } catch (e) {
      if (!terminal(i.state)) {
        this.send(i, { op: "cancel" });
        this.update(i, { state: "failed", reason: "error", error: String(e) });
      }
    } finally {
      this.wake.delete(i.id);
    }
  }
}

export function formatBytes(n: number) {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(i && n < 10 ? 1 : 0)} ${u[i]}`;
}
export function describe(i: Item) {
  const pct = i.chunks ? Math.floor((i.next / i.chunks) * 100) : 0;
  const why: Record<Reason, string> = {
    declined: "Declined",
    disabled: "Transfers are off on that device",
    unavailable: "That device cannot receive recordings",
    rate: "Too many offers. Try again in a minute",
    busy: "Already receiving this recording",
    space: "Not enough free space",
    expired: "Offer expired",
    link: "Connection lost. Resume after reconnecting",
    verify: "Integrity check failed",
    error: "Transfer error",
    cancelled: "Cancelled",
  };
  switch (i.state) {
    case "offered":
      return "Waiting for your answer";
    case "waiting":
      return "Waiting for recipient";
    case "sending":
    case "receiving":
      return `${pct}%`;
    case "verifying":
      return "Verifying";
    case "done":
      return i.dir === "in" ? "Verified and saved" : "Delivered and verified";
    case "have":
      return i.dir === "in"
        ? "Already on this device"
        : "Recipient already has it";
    default:
      return why[i.reason ?? "error"];
  }
}
