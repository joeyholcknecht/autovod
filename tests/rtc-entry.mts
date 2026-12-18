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
const send = PeerSync.prototype.send;
// A v0.12 device never sends capabilities or transfer messages.
PeerSync.prototype.send = function (m: any) {
  if (legacy && (m.type === "caps" || m.type === "xfer")) return;
  return send.call(this, m);
};
const room = new Room(store as any);
room.duration = () => 600;
room.receive = (m) => received.push({ ...m, at: performance.now() });
window.t = {
  room,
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
