import { useState } from "react";
import { Room, withTeam } from "./room.mts";
import { roster } from "./sync.mts";
import { TransferSettings } from "./TransferPanel";

export function SyncModal({
  room: r,
  onClose,
}: {
  room: Room;
  onClose: () => void;
}) {
  const [name, setName] = useState(r.profile.name),
    [id, setId] = useState(r.team?.id || ""),
    [team, setTeam] = useState(r.team?.name || ""),
    [members, setMembers] = useState(r.team?.roster.join("\n") || "");
  const [code, setCode] = useState(""),
    [reply, setReply] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const running = !!r.role;
  const run = async (fn: () => void | Promise<void>) => {
    setBusy(true);
    setNotice("");
    r.error = "";
    try {
      await fn();
    } catch (e) {
      r.fail(e);
    } finally {
      setBusy(false);
    }
  };
  function profile() {
    if (!name.trim()) throw Error("Enter your display name.");
    return { ...r.profile, name: name.trim() };
  }
  function save() {
    const t = {
      id: id || crypto.randomUUID(),
      name: team.trim(),
      roster: roster(members),
    };
    r.save(withTeam(profile(), t));
    setId(t.id);
    setNotice("Workspace saved on this device.");
  }
  const codes = (text: string, label: string) => (
    <>
      <textarea aria-label={label} readOnly rows={3} value={text} />
      <button
        onClick={() =>
          run(async () => {
            await navigator.clipboard.writeText(text);
            setNotice("Copied. Send privately to one teammate.");
          })
        }
      >
        Copy {label}
      </button>
    </>
  );
  return (
    <div className="shade">
      <div
        className="library-modal sync-modal"
        role="dialog"
        aria-label="Team workspace"
      >
        <div className="bar">
          <h2>Team workspace</h2>
          <span className="grow" />
          <button onClick={onClose}>Close</button>
        </div>
        <div className="sync-cols">
          <section className="sync-card">
            {running ? (
              <>
                <small>
                  {r.role === "organizer" ? "ROOM ORGANIZER" : "TEAM MEMBER"}
                </small>
                <h2>
                  {r.role === "member" && !r.peers.size
                    ? "Joining…"
                    : r.team?.name}
                </h2>
                <strong>{r.online.length} online</strong>
                {r.online.map((n, i) => (
                  <span key={i} className="team-online">
                    ● {n}
                  </span>
                ))}
                {!!r.online.length && (
                  <>
                    <small>SAVED ROSTER</small>
                    <div>
                      {r.team?.roster.join(" · ") || "No players listed"}
                    </div>
                  </>
                )}
                <p>
                  Everyone can control playback, share new notes and draw on the
                  video. Closing this panel keeps you connected.
                </p>
                <button
                  onClick={() => {
                    r.close();
                    onClose();
                  }}
                >
                  {r.role === "organizer" ? "End room" : "Leave room"}
                </button>
              </>
            ) : (
              <>
                <small>LOCAL PROFILE</small>
                <label>
                  Your display name
                  <input
                    placeholder="Gamertag"
                    maxLength={40}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <select
                  aria-label="Workspace"
                  value={id}
                  onChange={(e) => {
                    const t = r.profile.teams.find(
                      (x) => x.id === e.target.value,
                    );
                    setId(t?.id || "");
                    setTeam(t?.name || "");
                    setMembers(t?.roster.join("\n") || "");
                    setNotice("");
                  }}
                >
                  {r.profile.teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                  <option value="">＋ New workspace</option>
                </select>
                <input
                  aria-label="Team name"
                  placeholder="Team name"
                  maxLength={40}
                  value={team}
                  onChange={(e) => setTeam(e.target.value)}
                />
                <label>
                  Roster · one player per line
                  <textarea
                    rows={5}
                    placeholder="Player names"
                    value={members}
                    onChange={(e) => setMembers(e.target.value)}
                  />
                </label>
                <button disabled={busy} onClick={() => run(save)}>
                  Save workspace
                </button>
              </>
            )}
          </section>
          <section className="sync-card">
            {r.role !== "member" && (
              <>
                <small>INVITE A TEAMMATE</small>
                <p>
                  Open the same recording. Send one private invite per person.
                  Paste their reply here before inviting the next person.
                </p>
                {!r.pending && (
                  <button
                    disabled={busy || r.peers.size >= 7 || !r.duration()}
                    className="primary"
                    onClick={() =>
                      run(async () => {
                        if (!running) save();
                        setNotice("");
                        setReply("");
                        await r.offer();
                      })
                    }
                  >
                    Create invite code
                  </button>
                )}
                {r.invite && (
                  <>
                    {codes(r.invite, "invite code")}
                    <textarea
                      rows={2}
                      placeholder="Paste teammate’s join code"
                      value={reply}
                      onChange={(e) => setReply(e.target.value)}
                    />
                    <button
                      className="primary"
                      disabled={!reply.trim() || busy}
                      onClick={() =>
                        run(async () => {
                          await r.connect(reply);
                          setNotice("Connecting…");
                        })
                      }
                    >
                      Connect teammate
                    </button>
                  </>
                )}
              </>
            )}
            {!running && (
              <>
                <small>JOIN A ROOM</small>
                <textarea
                  placeholder="Paste organizer’s invite code"
                  rows={3}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
                <button
                  disabled={busy || !code.trim() || !r.duration()}
                  onClick={() =>
                    run(async () => {
                      r.save(profile());
                      await r.join(code);
                    })
                  }
                >
                  Generate join code
                </button>
              </>
            )}
            {r.answer && (
              <>
                <small>RETURN THIS CODE TO THE ORGANIZER</small>
                {codes(r.answer, "join code")}
              </>
            )}
            {r.pending && (
              <button
                onClick={() => {
                  r.cancel();
                  setNotice("");
                }}
              >
                Cancel invitation
              </button>
            )}
            {r.role === "member" && !r.pending && (
              <>
                <small>CONNECTED</small>
                <p>
                  The team roster is stored locally. Return to the film room to
                  review together.
                </p>
              </>
            )}
            {!r.duration() && <p>Import a video to start or join a room.</p>}
          </section>
        </div>
        {running && <TransferSettings room={r} />}
        {r.error ? (
          <div role="alert">{r.error}</div>
        ) : notice && !r.peers.size ? (
          <div role="status">{notice}</div>
        ) : null}
        <small>
          Up to 8 people · No account · WebRTC uses Google STUN. Codes include
          network information. Only connect with trusted people. Videos stay
          local unless you turn on transfers and send one.
        </small>
      </div>
    </div>
  );
}
