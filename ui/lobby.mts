import { Channel, invoke } from "@tauri-apps/api/core";

const bytes = new TextEncoder();
const encode = (v: Uint8Array) =>
  btoa(Array.from(v, (n) => String.fromCharCode(n)).join(""))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const decode = (s: string) =>
  Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (ch) =>
    ch.charCodeAt(0),
  );

// Only explicit join actions make a connection. A pasted code alone never does.
export function parseLobby(code: string) {
  const online = /^AVNET1:([1-9]\d{0,5}):([01]):([A-Za-z0-9_-]{43})$/.exec(
    code.trim(),
  );
  if (online && +online[1] <= 604800 && encode(decode(online[3])) === online[3])
    return {
      online: true as const,
      duration: +online[1],
      sharing: online[2] === "1",
      secret: online[3],
    };
  const match =
    /^AVLAN1:(\d{1,6}):([01]):(\d{1,3}(?:\.\d{1,3}){3}):(\d{4,5}):([\w-]{43})$/.exec(
      code.trim(),
    );
  if (!match) return;
  const [, d, sharing, ip, p, secret] = match;
  const x = ip.split(".").map(Number);
  if (
    +p < 1024 ||
    +p > 65535 ||
    +d <= 0 ||
    +d > 604800 ||
    x.some((n) => n > 255) ||
    !(
      x[0] === 10 ||
      (x[0] === 192 && x[1] === 168) ||
      (x[0] === 172 && x[1] >= 16 && x[1] <= 31)
    )
  )
    return;
  return {
    online: false as const,
    duration: +d,
    sharing: sharing === "1",
    ip,
    port: +p,
    secret,
  };
}
async function keyFor(secret: string) {
  return crypto.subtle.importKey("raw", decode(secret), "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}
async function seal(secret: string, kind: string, text: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: bytes.encode(kind) },
    await keyFor(secret),
    bytes.encode(text),
  );
  return encode(iv) + "." + encode(new Uint8Array(data));
}
async function unseal(secret: string, kind: string, text: string) {
  const [iv, data] = text.split(".");
  const raw = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: decode(iv), additionalData: bytes.encode(kind) },
    await keyFor(secret),
    decode(data),
  );
  return new TextDecoder().decode(raw);
}

// The broker sees a random topic, never the invite key. No retained messages.
// Bind the topic to all invite fields so a modified code cannot reach this room.
async function exchange(
  code: string,
  host: boolean,
  signal: AbortSignal,
  receive: (kind: string, data: string) => void,
  lost: () => void,
) {
  const { connect } = await import("mqtt");
  const topic =
    "autovod/v1/" +
    encode(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.encode(code))),
    );
  signal.throwIfAborted();
  const client = connect("wss://broker.emqx.io:8084/mqtt", {
    reconnectPeriod: 0,
    connectTimeout: 9000,
    clean: true,
    queueQoSZero: false,
    clientId: "av" + crypto.randomUUID().replaceAll("-", "").slice(0, 20),
  });
  const incoming = host ? ["hello", "answer"] : ["offer"];
  const channels = incoming.map((k) => topic + "/" + k);
  const failure = Error(
    "Internet signaling unavailable. Try a fresh invite or use manual exchange.",
  );
  await new Promise<void>((resolve, reject) => {
    let ready = false;
    const fail = () => {
      if (signal.aborted) return;
      if (ready) lost();
      else reject(failure);
    };
    const timer = setTimeout(fail, 12000);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        client.end(true);
        reject(Error("Invite cancelled."));
      },
      { once: true },
    );
    client.on("error", fail);
    client.on("close", fail);
    client.on("message", (channel, payload, packet) => {
      const i = channels.indexOf(channel);
      if (
        i >= 0 &&
        !packet.retain &&
        payload.length <= 100000 &&
        !signal.aborted
      )
        receive(incoming[i], payload.toString());
    });
    client.once("connect", () =>
      client.subscribe(channels, { qos: 1 }, (err, granted) => {
        if (err || !granted || granted.some((g) => g.qos === 128))
          return fail();
        clearTimeout(timer);
        ready = true;
        resolve();
      }),
    );
  });
  return async (kind: string, payload: string) => {
    signal.throwIfAborted();
    if (!client.connected) throw failure;
    await client.publishAsync(topic + "/" + kind, payload, {
      qos: 1,
      retain: false,
    });
  };
}

export class Lobby {
  private id = crypto.randomUUID();
  private secret = encode(crypto.getRandomValues(new Uint8Array(32)));
  private stopped = false;
  private channel?: Channel<string>;
  private net?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;
  stop() {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.timer);
    if (this.net) {
      this.net.abort();
      return;
    }
    if (this.channel) this.channel.onmessage = () => {};
    void invoke("lobby_stop", { id: this.id }).catch(() => {});
  }
  async start(
    ip: string,
    duration: number,
    sharing: boolean,
    offer: string,
    accept: (answer: string) => void,
    expired: (reason?: string) => void,
  ) {
    if (ip === "internet") {
      const code = [
        "AVNET1",
        Math.round(duration),
        sharing ? 1 : 0,
        this.secret,
      ].join(":");
      this.net = new AbortController();
      const encrypted = await seal(this.secret, "offer", offer);
      let sent = false;
      const lost = () =>
        expired(
          "Internet signaling disconnected. Create a fresh invite or use manual exchange.",
        );
      const send = await exchange(
        code,
        true,
        this.net.signal,
        async (kind, data) => {
          let raw: string;
          try {
            raw = await unseal(this.secret, kind, data);
          } catch {
            return;
          }
          if (this.stopped) return;
          if (kind === "hello" && raw === "join" && !sent) {
            sent = true;
            void send("offer", encrypted).catch(() => {
              if (!this.stopped) lost();
            });
          } else if (kind === "answer" && sent) {
            this.stop();
            accept(raw);
          }
        },
        lost,
      );
      this.timer = setTimeout(() => expired(), 180000);
      return code;
    }
    this.channel = new Channel<string>();
    this.channel.onmessage = async (payload) => {
      if (this.stopped) return;
      if (!payload) {
        expired();
        return;
      }
      let answer: string;
      try {
        answer = await unseal(this.secret, "answer", payload);
      } catch {
        return;
      }
      if (!this.stopped) {
        this.stop();
        accept(answer);
      }
    };
    const port = await invoke<number>("lobby_start", {
      id: this.id,
      offer: await seal(this.secret, "offer", offer),
      channel: this.channel,
    });
    if (this.stopped) {
      await invoke("lobby_stop", { id: this.id });
      throw Error("Invite cancelled.");
    }
    return [
      "AVLAN1",
      Math.round(duration),
      sharing ? 1 : 0,
      ip,
      port,
      this.secret,
    ].join(":");
  }
}
export async function fetchLobby(
  inv: NonNullable<ReturnType<typeof parseLobby>>,
  net = new AbortController(),
) {
  if (inv.online) {
    const { secret, duration, sharing } = inv;
    const code = ["AVNET1", duration, sharing ? 1 : 0, secret].join(":");

    const timeout = setTimeout(() => net.abort(), 25000);
    const stop = () => {
      clearTimeout(timeout);
      net.abort();
    };
    try {
      let deliver!: (s: string) => void;
      const pending = new Promise<string>((resolve) => {
        deliver = resolve;
      });
      net.signal.addEventListener("abort", () => deliver(""), { once: true });
      const send = await exchange(
        code,
        false,
        net.signal,
        async (_, data) => {
          try {
            deliver(await unseal(secret, "offer", data));
          } catch {
            /* Ignore unauthenticated publications. */
          }
        },
        stop,
      );
      await send("hello", await seal(secret, "hello", "join"));
      const offer = await pending;
      if (!offer)
        throw Error(
          "Organizer unavailable or invite expired. Ask for a fresh invite.",
        );
      return {
        offer,
        stop,
        reply: async (text: string) => {
          try {
            await send("answer", await seal(secret, "answer", text));
          } finally {
            stop();
          }
        },
      };
    } catch (e) {
      stop();
      throw e;
    }
  }
  const { ip, port, secret } = inv;
  const payload = await invoke<string>("lobby_exchange", {
    ip,
    port,
    answer: "",
  });
  let offer: string;
  try {
    offer = await unseal(secret, "offer", payload);
  } catch {
    throw Error("Invalid or expired invite. Ask for a new code.");
  }
  return {
    offer,
    stop: () => {},
    reply: async (text: string) => {
      const answer = await seal(secret, "answer", text);
      const result = await invoke<string>("lobby_exchange", {
        ip,
        port,
        answer,
      });
      if (result !== "ok")
        throw Error(
          "The organizer did not receive the reply. Try a fresh invite.",
        );
    },
  };
}
