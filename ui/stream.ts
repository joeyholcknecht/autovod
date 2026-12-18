/** A paused HTMLVideoElement may never deliver the first frame to a new peer.
 * Send the current frame on join and on pause/seek, even if the decoder is idle. */
export function captureReview(v: HTMLVideoElement) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(
    1,
    1080 / (v.videoHeight || 1080),
    1920 / (v.videoWidth || 1920),
  );
  canvas.width = Math.round((v.videoWidth || 1280) * scale);
  canvas.height = Math.round((v.videoHeight || 720) * scale);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw Error("Cannot create video capture.");
  function paint() {
    if (v.readyState >= 2)
      context!.drawImage(v, 0, 0, canvas.width, canvas.height);
  }
  paint();
  const stream = canvas.captureStream(30);
  let source: MediaStream | undefined;
  try {
    source = (
      v as HTMLVideoElement & { captureStream: () => MediaStream }
    ).captureStream();
    for (const track of source.getAudioTracks()) stream.addTrack(track);
    source.getVideoTracks().forEach((t) => t.stop());
  } catch {
    /* A silent recording can still be reviewed. */
  }
  let last = 0,
    frame = 0;
  function next(now: number) {
    if (now - last >= 30) {
      paint();
      last = now;
    }
    frame = v.requestVideoFrameCallback(next);
  }
  frame = v.requestVideoFrameCallback(next);
  const timer = setInterval(() => {
    if (v.paused || performance.now() - last > 400) paint();
  }, 500);
  v.addEventListener("seeked", paint);
  return {
    stream,
    stop() {
      clearInterval(timer);
      v.cancelVideoFrameCallback(frame);
      v.removeEventListener("seeked", paint);
      for (const track of stream.getTracks()) track.stop();
      source?.getTracks().forEach((track) => track.stop());
    },
  };
}
