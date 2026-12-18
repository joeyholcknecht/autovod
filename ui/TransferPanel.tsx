import { useState } from "react";
import { confirm, open } from "@tauri-apps/plugin-dialog";
import type { Room } from "./room.mts";
import { describe, formatBytes, resumable, type Item } from "./transfer.mts";

const RATES = [0, 5, 12, 25, 50];

/** Opt-in switch, rate cap and send action, shown inside the team panel. */
export function TransferSettings({ room: r }: { room: Room }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const targets = r.targets();
  const older =
    r.role === "member" && r.peers.size > 0 && !r.self
      ? "The organizer runs an older version. This room is playback-only."
      : "";
  const chosen = targets.filter((t) => picked.includes(t.id));
  async function send() {
    setNote("");
    const file = await open({
      filters: [
        { name: "Video", extensions: ["mp4", "mov", "webm", "mkv", "m4v"] },
      ],
    });
    if (!file) return;
    setBusy("Checking recording…");
    try {
      const p = await r.transfers.store.prepare(file);
      r.transfers.track(p.token);
      const names = chosen.map((t) => t.name).join(", ");
      const ok = await confirm(
        `Offer “${p.name}” (${formatBytes(p.size)}) to ${names}?\n\nEach recipient must accept and choose a folder before anything is sent. Only the file name, size and checksum are shared. Your folders stay private.`,
        { title: "Send recording", kind: "info" },
      );
      if (!ok) {
        await r.transfers.clear();
        return;
      }
      for (const t of chosen) await r.transfers.offer(t.id, p);
      setNote(`Offered to ${names}.`);
    } catch (e) {
      setNote(String(e));
    } finally {
      setBusy("");
    }
  }
  return (
    <section className="sync-card transfer-card">
      <small>RECORDING TRANSFERS · OPTIONAL</small>
      <label className="check">
        <input
          type="checkbox"
          checked={r.transfers.enabled}
          disabled={!r.role || !!older}
          onChange={(e) => r.setTransfers(e.target.checked)}
        />
        Allow sending and receiving recordings in this room
      </label>
      {older && <p>{older}</p>}
      {!r.role && (
        <p>Start or join a room first. Transfers are off by default.</p>
      )}
      {r.transfers.enabled && (
        <>
          <label>
            Upload limit
            <select
              value={r.transfers.limit.bytesPerSecond / 1024 ** 2}
              onChange={(e) => {
                r.transfers.limit.bytesPerSecond = +e.target.value * 1024 ** 2;
                r.changed();
              }}
            >
              {RATES.map((n) => (
                <option key={n} value={n}>
                  {n ? `${n} MB/s` : "No limit"}
                </option>
              ))}
            </select>
          </label>
          {targets.length ? (
            <div className="transfer-targets">
              {targets.map((t) => (
                <label key={t.id} className="check">
                  <input
                    type="checkbox"
                    checked={picked.includes(t.id)}
                    onChange={(e) =>
                      setPicked(
                        e.target.checked
                          ? [...picked, t.id]
                          : picked.filter((x) => x !== t.id),
                      )
                    }
                  />
                  {t.name}
                </label>
              ))}
            </div>
          ) : (
            <p>Nobody else in the room has transfers turned on yet.</p>
          )}
          <button
            className="primary"
            disabled={!chosen.length || !!busy}
            onClick={() => void send()}
          >
            {busy || "Send a recording…"}
          </button>
          {note && <p role="status">{note}</p>}
          <p>
            Files go directly between devices over the room connection. The
            organizer relays chunks between members without saving them. Each
            chunk and the finished file are checked with SHA-256. Existing files
            are never replaced.
          </p>
        </>
      )}
    </section>
  );
}

function Row({
  i,
  room: r,
  canAddPov,
  onAddPov,
  onMessage,
}: {
  i: Item;
  room: Room;
  canAddPov: boolean;
  onAddPov: (path: string) => void;
  onMessage: (s: string) => void;
}) {
  const active = ["waiting", "sending", "receiving", "verifying"].includes(
    i.state,
  );
  const elapsed = Math.max(0.001, (i.updated - i.started) / 1000);
  const rate = i.bytes / elapsed;
  return (
    <div className={"transfer-row " + i.state}>
      <div className="grow">
        <strong>{i.name}</strong>
        <small>
          {i.dir === "in" ? `from ${i.peerName}` : `to ${i.peerName}`} ·{" "}
          {formatBytes(i.size)} · {describe(i)}
          {(i.state === "sending" || i.state === "receiving") && rate > 0
            ? ` · ${formatBytes(rate)}/s`
            : ""}
          {i.resumedFrom
            ? ` · resumed at ${Math.floor((i.resumedFrom / i.chunks) * 100)}%`
            : ""}
        </small>
        {(i.state === "sending" ||
          i.state === "receiving" ||
          i.state === "verifying") && (
          <progress max={i.chunks} value={i.next} />
        )}
      </div>
      {i.state === "offered" && (
        <>
          <button
            className="primary"
            onClick={async () => {
              const folder = await open({
                directory: true,
                title: "Save recording to…",
              });
              if (typeof folder === "string")
                await r.transfers.accept(i.id, folder);
              const after = r.transfers.items.get(i.id);
              if (after?.error) onMessage(after.error);
            }}
          >
            Accept…
          </button>
          <button onClick={() => r.transfers.decline(i.id)}>Decline</button>
        </>
      )}
      {active && (
        <button onClick={() => void r.transfers.cancel(i.id)}>Cancel</button>
      )}
      {i.dir === "in" &&
        (i.state === "failed" || i.state === "cancelled") &&
        i.folder && (
          <button
            title="Remove the partial file from the destination folder"
            onClick={() =>
              void r.transfers
                .cancel(i.id, true)
                .then(() => r.transfers.clear())
            }
          >
            Discard partial
          </button>
        )}
      {resumable(i) && r.targets().some((t) => t.name === i.peerName) && (
        <button
          onClick={() => {
            const to = r.targets().find((t) => t.name === i.peerName)!.id;
            r.transfers.retry(i.id, to).catch((e) => onMessage(String(e)));
          }}
        >
          Resume
        </button>
      )}
      {i.dir === "in" &&
        i.path &&
        (i.state === "done" || i.state === "have") && (
          <button
            disabled={!canAddPov}
            onClick={() => onAddPov(i.path!)}
            title="Open beside the main video"
          >
            + POV
          </button>
        )}
    </div>
  );
}

/** Floating list of offers and transfers so prompts appear without opening the panel. */
export function TransferDock(props: {
  room: Room;
  canAddPov: boolean;
  onAddPov: (path: string) => void;
  onMessage: (s: string) => void;
}) {
  const [open, setOpen] = useState(true);
  const items = props.room.transfers.list();
  const pending = items.filter((i) => i.state === "offered").length;
  return (
    <aside className="transfer-dock" aria-label="Recording transfers">
      <div className="bar">
        <strong className="grow">
          Transfers{pending ? ` · ${pending} waiting for you` : ""}
        </strong>
        <button onClick={() => void props.room.transfers.clear()}>
          Clear finished
        </button>
        <button onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</button>
      </div>
      {(open || pending > 0) &&
        items
          .filter((i) => open || i.state === "offered")
          .map((i) => <Row key={i.id} i={i} {...props} />)}
    </aside>
  );
}
