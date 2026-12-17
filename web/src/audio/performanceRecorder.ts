export type MicExportMode = "mixed" | "vocal";

export interface RecordedPerformance {
  blob: Blob;
  mimeType: string;
  extension: string;
  mode: MicExportMode;
}

function pickSupportedMimeType(): { mimeType: string; extension: string } {
  const candidates: Array<{ mimeType: string; extension: string }> = [
    { mimeType: "audio/webm;codecs=opus", extension: "webm" },
    { mimeType: "audio/webm", extension: "webm" },
    { mimeType: "audio/mp4", extension: "m4a" },
    { mimeType: "audio/ogg;codecs=opus", extension: "ogg" },
  ];
  if (typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function") {
    for (const c of candidates) {
      if (MediaRecorder.isTypeSupported(c.mimeType)) {
        return c;
      }
    }
  }
  return { mimeType: "", extension: "webm" };
}

/**
 * Mixes the host computer's karaoke backing track and the user's mic stream
 * in real time and records either "mixed" (backing + mic) or "vocal" (mic track only).
 */
export class PerformanceRecorder {
  private ctx: AudioContext | null = null;
  private recorder: MediaRecorder | null = null;
  private trackGain: GainNode | null = null;
  private micGain: GainNode | null = null;
  private trackSource: MediaStreamAudioSourceNode | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private chunks: BlobPart[] = [];
  private mimeType = "";
  private extension = "webm";
  private mode: MicExportMode = "mixed";
  private stopPromise: Promise<RecordedPerformance | null> | null = null;

  get isRecording(): boolean {
    return this.recorder !== null && this.recorder.state === "recording";
  }

  start(
    micStream: MediaStream,
    trackStream: MediaStream | null,
    mode: MicExportMode,
  ): void {
    this.abort();

    if (typeof MediaRecorder === "undefined") {
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx({ latencyHint: "interactive" });
    const dest = ctx.createMediaStreamDestination();

    const micSource = ctx.createMediaStreamSource(micStream);
    const micGain = ctx.createGain();
    micGain.gain.value = 1.0;
    micSource.connect(micGain);
    micGain.connect(dest);

    let trackSource: MediaStreamAudioSourceNode | null = null;
    let trackGain: GainNode | null = null;
    if (trackStream && trackStream.getAudioTracks().length > 0) {
      trackSource = ctx.createMediaStreamSource(trackStream);
      trackGain = ctx.createGain();
      trackGain.gain.value = mode === "mixed" ? 1.0 : 0.0;
      trackSource.connect(trackGain);
      trackGain.connect(dest);
    }

    const picked = pickSupportedMimeType();
    const recorder = picked.mimeType
      ? new MediaRecorder(dest.stream, { mimeType: picked.mimeType })
      : new MediaRecorder(dest.stream);

    this.ctx = ctx;
    this.recorder = recorder;
    this.trackGain = trackGain;
    this.micGain = micGain;
    this.trackSource = trackSource;
    this.micSource = micSource;
    this.chunks = [];
    this.mimeType = recorder.mimeType || picked.mimeType || "audio/webm";
    this.extension = picked.extension;
    this.mode = mode;

    recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };

    recorder.start(500);
  }

  setExportMode(mode: MicExportMode): void {
    this.mode = mode;
    if (this.ctx && this.trackGain) {
      this.trackGain.gain.setTargetAtTime(
        mode === "mixed" ? 1.0 : 0.0,
        this.ctx.currentTime,
        0.015,
      );
    }
  }

  async stop(): Promise<RecordedPerformance | null> {
    if (this.stopPromise) {
      return this.stopPromise;
    }
    const recorder = this.recorder;
    if (!recorder || recorder.state === "inactive") {
      this.cleanup();
      return null;
    }

    this.stopPromise = new Promise<RecordedPerformance | null>((resolve) => {
      recorder.onstop = () => {
        const blob = new Blob(this.chunks, { type: this.mimeType || "audio/webm" });
        const result: RecordedPerformance | null =
          blob.size > 0
            ? {
                blob,
                mimeType: this.mimeType,
                extension: this.extension,
                mode: this.mode,
              }
            : null;
        this.cleanup();
        resolve(result);
      };
      recorder.onerror = () => {
        this.cleanup();
        resolve(null);
      };
      try {
        recorder.stop();
      } catch {
        this.cleanup();
        resolve(null);
      }
    });

    return this.stopPromise;
  }

  abort(): void {
    const recorder = this.recorder;
    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = null;
      recorder.onerror = null;
      try {
        recorder.stop();
      } catch {
        // Ignore stop errors on abort
      }
    }
    this.cleanup();
  }

  private cleanup(): void {
    for (const node of [this.trackSource, this.micSource, this.trackGain, this.micGain]) {
      if (node) {
        try {
          node.disconnect();
        } catch {
          // Ignore already disconnected
        }
      }
    }
    if (this.ctx && this.ctx.state !== "closed") {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.recorder = null;
    this.trackGain = null;
    this.micGain = null;
    this.trackSource = null;
    this.micSource = null;
    this.chunks = [];
    this.stopPromise = null;
  }
}
