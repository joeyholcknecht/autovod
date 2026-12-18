import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";

type Provider = "ollama" | "openai" | "anthropic" | "gemini";

const DEFAULTS: Record<Provider, { label: string; model: string; cost: string }> = {
  ollama: {
    label: "Ollama (Local)",
    model: "llama3.2",
    cost: "Runs locally on your PC · no external network or API charges.",
  },
  openai: {
    label: "ChatGPT (OpenAI API)",
    model: "gpt-4o-mini",
    cost: "Sends only the text summary below to api.openai.com using your API key (standard API charges apply).",
  },
  anthropic: {
    label: "Claude (Anthropic API)",
    model: "claude-3-5-sonnet-latest",
    cost: "Sends only the text summary below to api.anthropic.com using your API key (standard API charges apply).",
  },
  gemini: {
    label: "Gemini (Google API)",
    model: "gemini-2.5-flash",
    cost: "Sends only the text summary below to generativelanguage.googleapis.com using your API key (standard API charges apply).",
  },
};

export function CoachModal({
  brief,
  onClose,
}: {
  brief: string;
  onClose: () => void;
}) {
  const [provider, setProvider] = useState<Provider>("ollama");
  const [model, setModel] = useState(DEFAULTS.ollama.model);
  const [apiKey, setApiKey] = useState("");
  const [prompt, setPrompt] = useState(
    "Identify our top 2 Hardpoint or map-control adjustments based strictly on this data.",
  );
  const [reply, setReply] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const info = DEFAULTS[provider];

  return (
    <div className="shade">
      <div className="library-modal" role="dialog" aria-label="Optional AI Coach">
        <div className="bar">
          <h2>Optional AI Coach</h2>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="lib-filters">
          <select
            aria-label="AI provider"
            value={provider}
            onChange={(e) => {
              const p = e.target.value as Provider;
              setProvider(p);
              setModel(DEFAULTS[p].model);
              setErr("");
            }}
          >
            {(Object.keys(DEFAULTS) as Provider[]).map((p) => (
              <option key={p} value={p}>
                {DEFAULTS[p].label}
              </option>
            ))}
          </select>
          <input
            aria-label="Model"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="Model"
          />
          {provider !== "ollama" && (
            <input
              aria-label="API key"
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="API key (session only)"
            />
          )}
        </div>

        <p className="hp-note">
          {info.cost} Video and raw frames never leave your computer. API keys
          stay in memory for this session only.
        </p>

        <label>
          Coaching question
          <input
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </label>

        <details>
          <summary>Exact data sent ({brief.length} chars)</summary>
          <pre className="coach-preview">{brief}</pre>
        </details>

        <div className="bar">
          <button
            type="button"
            className="primary"
            disabled={busy || !prompt.trim()}
            onClick={() => {
              setBusy(true);
              setErr("");
              void invoke<string>("ask_coach", {
                provider,
                model,
                apiKey,
                prompt,
                context: brief,
              })
                .then((text) => setReply(text))
                .catch((e) => setErr(String(e)))
                .finally(() => setBusy(false));
            }}
          >
            {busy ? "Asking..." : "Send with permission"}
          </button>
        </div>

        {err && <p role="alert">{err}</p>}
        {reply && <pre className="coach-reply">{reply}</pre>}
      </div>
    </div>
  );
}
