// Browser entry for tests/transfer-rtc.mjs. Runs the real Room and WebRTC code with
// an in-memory store in place of the native commands.
import { Room } from "../ui/room.mts";
import { PeerSync } from "../ui/sync.mts";
import { memoryStore, pattern, sha256 } from "./memoryStore.mjs";

declare global {
  interface Window {
    t: any;
  }
}
const files: Record<string, Uint8Array> = {};
const store = memoryStore({ files, label: location.hash.slice(1) });
const received: any[] = [];
let legacy = false;
const trace: string[] = [];
const send = PeerSync.prototype.send;
// A v0.12 device never sends capabilities or transfer messages.
PeerSync.prototype.send = function (m: any) {
  if (legacy && (m.type === "caps" || m.type === "xfer")) return;
  if (m.type !== "xfer" && m.type !== "state")
    trace.push(
      `${Math.round(performance.now())} out ${m.type} dc=${this.dc?.readyState}`,
    );
  return send.call(this, m);
};
const inbound = (Room.prototype as any).inbound;
(Room.prototype as any).inbound = function (p: any, m: any) {
  trace.push(
    `${Math.round(performance.now())} in ${m.type} known=${this.peers.has(p)} name=${this.peers.get(p) ?? "-"}`,
  );
  return inbound.call(this, p, m);
};
const room = new Room(store as any);
room.duration = () => 600;
room.receive = (m) => received.push({ ...m, at: performance.now() });
const ready: string[] = [];
room.onMainReady = (path) => {
  ready.push(path);
  room.mainReady();
};
window.t = {
  room,
  trace,
  ready,
  /** Organizer: share a synthetic recording and an animated canvas as its playback. */
  async share(path: string, size: number) {
    files[path] = pattern(size, 99);
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const g = canvas.getContext("2d")!;
    let n = 0;
    setInterval(() => {
      g.fillStyle = `hsl(${n++ % 360} 70% 40%)`;
      g.fillRect(0, 0, 640, 360);
      g.fillStyle = "#fff";
      g.fillRect((n * 7) % 600, 150, 40, 40);
    }, 33);
    const stream = canvas.captureStream(30);
    room.mainPath = () => path;
    room.capture = () => stream;
    room.setShareMain(true);
    return sha256(files[path]);
  },
  /** Member without the recording. */
  noFile() {
    room.duration = () => room.fallback;
  },
  async frames() {
    if (!room.stream) return 0;
    const v = document.createElement("video");
    v.muted = true;
    v.srcObject = room.stream;
    await v.play().catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));
    return v.videoWidth;
  },
  store,
  received,
  legacy(on: boolean) {
    legacy = on;
  },
  file(path: string, size: number, seed: number) {
    files[path] = pattern(size, seed);
    return sha256(files[path]);
  },
  async team(name: string) {
    room.save({
      name,
      teams: [
        { id: crypto.randomUUID(), name: "Test Team", roster: ["A", "B"] },
      ],
      selected: "",
    });
    room.save({ ...room.profile, selected: room.profile.teams[0].id });
  },
  name(n: string) {
    room.save({ ...room.profile, name: n });
  },
  async offerTo(path: string, targetName: string) {
    const p = await store.prepare(path);
    const to = room.targets().find((x) => x.name === targetName);
    if (!to)
      throw Error(
        "no target " + targetName + " in " + JSON.stringify(room.peerList()),
      );
    return room.transfers.offer(to.id, p);
  },
  items: () => room.transfers.list().map(({ token, ...i }) => i),
  async digest(folder: string, name: string) {
    const b = store.folders.get(folder)?.get(name);
    return b ? sha256(b) : null;
  },
  partBytes: () =>
    [...store.parts.values()].reduce(
      (a: number, b: Uint8Array) => a + b.length,
      0,
    ),
};
