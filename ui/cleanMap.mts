export function cleanMinimapImage(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const w = img.width || 192;
      const h = img.height || 120;
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d");
      if (!ctx) return resolve(dataUrl);
      ctx.drawImage(img, 0, 0, w, h);
      const id = ctx.getImageData(0, 0, w, h);
      const d = id.data;
      const luma = (i: number) =>
        0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const visited = new Uint8Array(w * h);
      const queue: number[] = [];
      const push = (x: number, y: number) => {
        const p = y * w + x;
        if (visited[p]) return;
        const idx = p * 4;
        const yv = luma(idx);
        const chroma =
          Math.max(d[idx], d[idx + 1], d[idx + 2]) -
          Math.min(d[idx], d[idx + 1], d[idx + 2]);
        if (yv >= 36 && (yv < 125 || chroma > 18)) {
          visited[p] = 1;
          queue.push(p);
        }
      };
      for (let x = 0; x < w; x++) {
        push(x, 0);
        push(x, h - 1);
      }
      for (let y = 0; y < h; y++) {
        push(0, y);
        push(w - 1, y);
      }
      for (let head = 0; head < queue.length; head++) {
        const p = queue[head];
        const x = p % w;
        const y = (p - x) / w;
        if (x > 0) push(x - 1, y);
        if (x + 1 < w) push(x + 1, y);
        if (y > 0) push(x, y - 1);
        if (y + 1 < h) push(x, y + 1);
      }
      for (let p = 0; p < w * h; p++) {
        const i = p * 4;
        if (visited[p]) {
          d[i] = 18;
          d[i + 1] = 21;
          d[i + 2] = 26;
        } else {
          const g = Math.round(luma(i));
          d[i] = g;
          d[i + 1] = g;
          d[i + 2] = g;
        }
      }
      ctx.putImageData(id, 0, 0);
      resolve(c.toDataURL("image/png"));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
