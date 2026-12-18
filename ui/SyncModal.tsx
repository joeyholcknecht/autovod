import { parseLobby } from "./lobby.mts";
import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Room, inviteDuration, withTeam } from "./room.mts";
import { roster } from "./sync.mts";
import { TransferSettings } from "./TransferPanel";

export function SyncModal({
  room: r,
  initialMode,
  onClose,
}: {
  room: Room;
  initialMode?: "" | "create" | "join";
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
  const [mode, setMode] = useState<"" | "create" | "join">(
    r.role === "member" ? "join" : r.role ? "create" : (initialMode ?? ""),
  );
  const [route, setRoute] = useState("internet");
  const automatic = parseLobby(code);
  const address = () => invoke<string>("room_lan_address");
  const lanOption = (
    <label>
      Invite method
      <select
        aria-label="Invite method"
        disabled={busy}
        value={route}
        onChange={(e) => setRoute(e.target.value)}
      >
        <option value="internet">Internet · one code</option>
        <option value="lan">Trusted LAN · one code</option>
        <option value="manual">Manual · two codes</option>
      </select>
      <small>
        {route === "internet"
          ? "Uses the public EMQX test broker for encrypted signaling only. Video requires direct WebRTC."
          : route === "lan"
            ? "Opens a temporary listener and includes your private address in the invite."
            : "Send your invite, then paste your teammate’s reply."}
      </small>
    </label>
  );
  const length = inviteDuration(code);
  const haveCopy =
    !!length && !!r.duration() && Math.abs(length - r.duration()) <= 1;
  const clock = (n: number) =>
    `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, "0")}`;
  const nameField = (
    <label>
      Your display name
      <input
        placeholder="Gamertag"
        maxLength={40}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
    </label>
  );
  const joinAs = (need?: "stream" | "download", folder?: string) =>
    run(async () => {
      r.save(profile());
      await r.join(
        code,
        need,
        folder,
        automatic && !automatic.online ? await address() : undefined,
      );
    });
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
        {!running && mode === "" && (
          <section className="sync-card sync-start">
            {nameField}
            <div className="sync-choices">
              <button
                className="sync-choice"
                disabled={!r.duration() || busy}
                onClick={() => setMode("create")}
              >
                <strong>Create a review</strong>
                <span>
                  {r.duration()
                    ? "Use the recording open now and invite teammates one at a time."
                    : "Open the recording you want to review first."}
                </span>
              </button>
              <button
                className="sync-choice"
                disabled={busy}
                onClick={() => setMode("join")}
              >
                <strong>Join a review</strong>
                <span>
                  Paste an invite. No copy of the recording? Stream it or
                  download it from the organizer.
                </span>
              </button>
            </div>
          </section>
        )}
        {!running && mode === "join" && (
          <section className="sync-card sync-start">
            <button className="sync-back" onClick={() => setMode("")}>
              ← Back
            </button>
            <small>JOIN A REVIEW</small>
            {nameField}
            <p>
              {automatic
                ? automatic.online
                  ? "Internet invite · encrypted signaling through the public EMQX test broker. Your app replies automatically."
                  : "One-code invite · choose how to join. Your device replies automatically over the local network."
                : code.trim() && length
                  ? "Manual invite · send the join code back to the organizer."
                  : "Paste a private invite from a trusted organizer."}
            </p>
            <textarea
              placeholder="Paste organizer’s invite code"
              rows={3}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            {!code.trim() ? (
              <p>Ask the organizer for a private invite code.</p>
            ) : !length ? (
              <p>That doesn’t look like a room invite.</p>
            ) : automatic && !automatic.sharing && !haveCopy ? (
              <p>
                Sharing is off. Open the same recording or ask the organizer to
                enable sharing and send a fresh code.
              </p>
            ) : haveCopy ? (
              <>
                <p>
                  You have this recording open. Everyone keeps full quality.
                </p>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => joinAs()}
                >
                  {automatic
                    ? "Join with local recording"
                    : "Generate join code"}
                </button>
              </>
            ) : (
              <>
                <p>
                  The organizer’s recording ({clock(length)}) isn’t open here.
                  Open your own copy of the same recording, or choose how to
                  watch:
                </p>
                <div className="sync-choices">
                  <button
                    className="sync-choice"
                    disabled={busy}
                    onClick={() => joinAs("stream")}
                  >
                    <strong>Stream · no download</strong>
                    <span>
                      Compressed video that follows the organizer’s player. No
                      clips or analysis.
                    </span>
                  </button>
                  <button
                    className="sync-choice"
                    disabled={busy}
                    onClick={async () => {
                      const folder = await open({
                        directory: true,
                        title: "Save the recording to…",
                      });
                      if (typeof folder === "string")
                        await joinAs("download", folder);
                    }}
                  >
                    <strong>Download · best quality</strong>
                    <span>
                      Watch the stream while the full file downloads and is
                      verified, then switch to it automatically. Needs free
                      space for the whole recording.
                    </span>
                  </button>
                </div>
              </>
            )}
          </section>
        )}
        {(running || mode === "create") && (
          <div className="sync-cols">
            <section className="sync-card">
              {running ? (
                <>
                  <small>
                    {r.role === "organizer" ? "ROOM ORGANIZER" : "TEAM MEMBER"}
                  </small>
                  <h2>
                    {r.role === "member" && !r.peers.size
                      ? r.answer
                        ? "Waiting for organizer"
                        : r.automatic
                          ? "Connecting…"
                          : "Preparing join code…"
                      : r.team?.name}
                  </h2>
                  {r.online.length > 0 ? (
                    <strong>{r.online.length} online</strong>
                  ) : r.peers.size > 0 ? (
                    <strong>Waiting for roster…</strong>
                  ) : null}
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
                    Everyone can control playback, share new notes and draw on
                    the video. Closing this panel keeps you connected.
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
                  <button className="sync-back" onClick={() => setMode("")}>
                    ← Back
                  </button>
                  <small>LOCAL PROFILE</small>
                  {nameField}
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
                    Send one private invite per person. Enable sharing before
                    inviting someone without the recording.
                  </p>
                  <label className="check">
                    <input
                      type="checkbox"
                      disabled={!!r.pending}
                      checked={r.shareMain}
                      onChange={(e) => r.setShareMain(e.target.checked)}
                    />
                    Let teammates without this recording stream it or download
                    it from me
                  </label>
                  {!r.pending && lanOption}
                  {!r.pending && (
                    <button
                      disabled={busy || r.peers.size >= 7 || !r.duration()}
                      className="primary"
                      onClick={() =>
                        run(async () => {
                          if (!running) save();
                          setNotice("");
                          setReply("");
                          await r.offer(
                            route === "internet"
                              ? "internet"
                              : route === "lan"
                                ? await address()
                                : undefined,
                          );
                        })
                      }
                    >
                      Create invite code
                    </button>
                  )}
                  {r.invite && (
                    <>
                      {codes(r.invite, "invite code")}
                      {r.automatic ? (
                        <p>
                          Send this code privately. It expires in three minutes.
                          Your teammate connects automatically.
                        </p>
                      ) : (
                        <>
                          <textarea
                            rows={2}
                            placeholder="Paste teammate’s join code"
                            value={reply}
                            onChange={(e) => setReply(e.target.value)}
                          />
                          <button
                            className="primary"
                            disabled={!reply.trim() || busy || r.connecting}
                            onClick={() =>
                              run(async () => {
                                await r.connect(reply);
                                setNotice("Connecting…");
                              })
                            }
                          >
                            {r.connecting
                              ? "Connecting to teammate…"
                              : "Connect teammate"}
                          </button>
                        </>
                      )}
                    </>
                  )}
                </>
              )}
              {r.role === "member" && r.automatic && r.pending && (
                <p>
                  Sending your reply automatically. Keep the organizer’s app
                  open.
                </p>
              )}
              {r.answer && (
                <>
                  <small>STEP 2 · RETURN YOUR JOIN CODE</small>
                  <p>
                    Send this code to the organizer now. They must paste it
                    under their invite and click <b>Connect teammate</b>. Keep
                    this window open until you see the roster.
                  </p>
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
              {r.role === "member" && !r.pending && !!r.online.length && (
                <>
                  <small>CONNECTED</small>
                  <button className="primary" onClick={onClose}>
                    Watch together
                  </button>
                  <p>
                    The team roster is stored locally. Return to the film room
                    to review together.
                  </p>
                </>
              )}
              {!r.duration() && <p>Import a video to start a room.</p>}
            </section>
          </div>
        )}
        {running && !r.pending && <TransferSettings room={r} />}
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
