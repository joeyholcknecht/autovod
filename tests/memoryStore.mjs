// In-memory stand-in for the native transfer commands, with the same rules:
// per-chunk SHA-256, in-order writes, final checksum, no overwrites, dedupe and resume.
import {
  CHUNK,
  HEADER,
  encodeFrame,
  frameHeader,
  chunkCount,
} from "../ui/transfer.mts";

const hex = (b) =>
  Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join(
    "",
  );
export const sha256 = async (bytes) =>
  hex(await crypto.subtle.digest("SHA-256", bytes));
const candidate = (name, n) =>
  n < 2 ? name : name.replace(/(\.[^.]+)$/, ` (${n})$1`);

export function memoryStore({
  files = {},
  free = Infinity,
  corrupt = new Set(),
  label = "",
} = {}) {
  const sources = new Map();
  const sinks = new Map();
  const folders = new Map(); // folder -> Map(name -> bytes)
  const parts = new Map(); // folder + sha -> Uint8Array prefix
  const hashes = new Map(); // "folder/name" -> sha
  let tokens = 0;
  const store = {
    folders,
    parts,
    sources,
    reads: 0,
    writes: 0,
    rejected: 0,
    corrupt,
    async prepare(path) {
      const bytes = files[path];
      if (!bytes) throw Error("Choose a recording to send");
      const token = `${label}t${++tokens}`;
      sources.set(token, bytes);
      return {
        token,
        name: path.split("/").pop(),
        size: bytes.length,
        sha256: await sha256(bytes),
      };
    },
    async frame(token, id, index) {
      const bytes = sources.get(token);
      if (!bytes) throw Error("Recording no longer selected");
      store.reads++;
      const payload = bytes.subarray(
        index * CHUNK,
        Math.min(bytes.length, (index + 1) * CHUNK),
      );
      const frame = await encodeFrame(id, index, payload);
      // Simulate a damaged chunk once per listed index.
      if (corrupt.has(index)) {
        corrupt.delete(index);
        frame[HEADER + 1] ^= 0xff;
      }
      return frame;
    },
    async release(token) {
      sources.delete(token);
    },
    async check(dir, name, size, sha) {
      const folder = folders.get(dir) ?? new Map();
      for (const [n, b] of folder)
        if (b.length === size && (await sha256(b)) === sha)
          return { existing: `${dir}/${n}`, resume: 0, free, need: 0, name };
      const have = parts.get(dir + sha)?.length ?? 0;
      const resume = Math.floor(have / CHUNK);
      return {
        existing: null,
        resume,
        free,
        need: size - resume * CHUNK,
        name,
      };
    },
    async open(dir, id, name, size, sha) {
      if (
        sinks.has(id) ||
        [...sinks.values()].some((s) => s.sha === sha && s.dir === dir)
      )
        throw Error("This recording is already being received");
      const prefix = parts.get(dir + sha) ?? new Uint8Array();
      const next = Math.floor(Math.min(prefix.length, size) / CHUNK);
      const buf = new Uint8Array(size);
      buf.set(prefix.subarray(0, next * CHUNK));
      sinks.set(id, {
        dir,
        name,
        size,
        sha,
        next,
        chunks: chunkCount(size),
        buf,
      });
      parts.set(dir + sha, buf.subarray(0, next * CHUNK));
      return next;
    },
    async write(frame) {
      const h = frameHeader(frame);
      const s = h && sinks.get(h.id);
      if (!s) throw Error("Unknown transfer");
      if (h.index !== s.next) throw Error(`order:${s.next}`);
      const payload = frame.subarray(HEADER);
      const expect = Math.min(CHUNK, s.size - h.index * CHUNK);
      if (
        payload.length !== expect ||
        (await sha256(payload)) !== hex(frame.subarray(24, 56))
      ) {
        store.rejected++;
        throw Error(`corrupt:${s.next}`);
      }
      // The native command holds a lock for the whole write. Mirror that atomicity.
      if (sinks.get(h.id) !== s) throw Error("Unknown transfer");
      s.buf.set(payload, h.index * CHUNK);
      s.next++;
      store.writes++;
      parts.set(
        s.dir + s.sha,
        s.buf.subarray(0, Math.min(s.size, s.next * CHUNK)),
      );
      return s.next;
    },
    async finish(id) {
      const s = sinks.get(id);
      sinks.delete(id);
      if (!s || s.next !== s.chunks) throw Error("Transfer incomplete");
      parts.delete(s.dir + s.sha);
      if ((await sha256(s.buf)) !== s.sha)
        throw Error("Final verification failed");
      const folder = folders.get(s.dir) ?? new Map();
      folders.set(s.dir, folder);
      let n = 1;
      while (folder.has(candidate(s.name, n))) n++;
      const name = candidate(s.name, n);
      folder.set(name, s.buf);
      hashes.set(`${s.dir}/${name}`, s.sha);
      return `${s.dir}/${name}`;
    },
    async abort(id, discard) {
      const s = sinks.get(id);
      sinks.delete(id);
      if (s && discard) parts.delete(s.dir + s.sha);
    },
  };
  return store;
}

export function pattern(size, seed = 1) {
  const out = new Uint8Array(size);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < size; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    out[i] = x & 255;
  }
  return out;
}
