import { useEffect, useRef, useState } from "react";

export type DrawingStroke = {
  color: string;
  pts: [number, number][];
};

export type SavedDrawing = {
  t: number;
  note?: string;
  strokes: DrawingStroke[];
};

export const COLORS = ["#bcfa57", "#69c7ff", "#ff6b6b", "#ffffff"];

export function Telestrator({
  active,
  strokes,
  onChange,
}: {
  active: boolean;
  strokes: DrawingStroke[];
  onChange: (next: DrawingStroke[]) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [color, setColor] = useState(COLORS[0]);
  const drawing = useRef<DrawingStroke | null>(null);

  // Anchor normalized points to the actual image, excluding letterboxing.
  useEffect(() => {
    const layer = canvas.current?.parentElement;
    const box = layer?.parentElement;
    const video = box?.querySelector("video");
    if (!layer || !box || !video || !box.matches(".video-box,.live-frame"))
      return;
    const fit = () => {
      if (!video.videoWidth || !video.videoHeight) return;
      const scale = Math.min(
        video.clientWidth / video.videoWidth,
        video.clientHeight / video.videoHeight,
      );
      const w = video.videoWidth * scale,
        h = video.videoHeight * scale;
      Object.assign(layer.style, {
        width: w + "px",
        height: h + "px",
        left: video.offsetLeft + (video.clientWidth - w) / 2 + "px",
        top: video.offsetTop + (video.clientHeight - h) / 2 + "px",
      });
    };
    const observer = new ResizeObserver(fit);
    observer.observe(video);
    video.addEventListener("resize", fit);
    fit();
    return () => {
      observer.disconnect();
      video.removeEventListener("resize", fit);
    };
  }, []);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width && rect.height) {
      el.width = Math.round(rect.width);
      el.height = Math.round(rect.height);
    }
    const ctx = el.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, el.width, el.height);
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of strokes) {
      if (s.pts.length < 2) continue;
      ctx.strokeStyle = s.color;
      ctx.beginPath();
      ctx.moveTo(s.pts[0][0] * el.width, s.pts[0][1] * el.height);
      for (let i = 1; i < s.pts.length; i++) {
        ctx.lineTo(s.pts[i][0] * el.width, s.pts[i][1] * el.height);
      }
      ctx.stroke();
    }
  }, [strokes, active]);

  useEffect(() => {
    if (!active) return;
    function undo(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        (!e.ctrlKey && !e.metaKey) ||
        e.altKey ||
        e.shiftKey ||
        e.key.toLowerCase() !== "z" ||
        e.isComposing
      )
        return;
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable ||
          e.target.closest("input,textarea,select"))
      )
        return;
      if (
        document.querySelector(".atlas") &&
        !canvas.current?.closest(".atlas")
      )
        return;
      e.preventDefault();
      if (e.repeat || !strokes.length) return;
      drawing.current = null;
      onChange(strokes.slice(0, -1));
    }
    window.addEventListener("keydown", undo);
    return () => window.removeEventListener("keydown", undo);
  }, [active, strokes, onChange]);

  function pt(e: React.PointerEvent<HTMLCanvasElement>): [number, number] {
    const r = e.currentTarget.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    ];
  }

  return (
    <div className={"telestrator " + (active ? "draw-active" : "")}>
      <canvas
        ref={canvas}
        onPointerDown={(e) => {
          if (!active || !e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const p = pt(e);
          drawing.current = { color, pts: [p, p] };
          onChange([...strokes, drawing.current]);
        }}
        onPointerMove={(e) => {
          if (!active || !drawing.current) return;
          if (drawing.current.pts.length >= 2000) return;
          drawing.current.pts.push(
            pt(e).map((n) => Math.round(n * 10000) / 10000) as [number, number],
          );
          onChange([...strokes.slice(0, -1), { ...drawing.current }]);
        }}
        onLostPointerCapture={() => {
          drawing.current = null;
        }}
        onPointerCancel={() => {
          drawing.current = null;
        }}
        onPointerUp={() => {
          drawing.current = null;
        }}
      />
      {active && (
        <div className="draw-tools">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={"Color " + c}
              className={"swatch-btn " + (color === c ? "selected" : "")}
              style={{ background: c }}
              onClick={() => setColor(c)}
            />
          ))}
          <button
            type="button"
            disabled={!strokes.length}
            onClick={() => onChange(strokes.slice(0, -1))}
          >
            Undo
          </button>
          <button
            type="button"
            disabled={!strokes.length}
            onClick={() => onChange([])}
          >
            Clear
          </button>
        </div>
      )}
    </div>
  );
}
