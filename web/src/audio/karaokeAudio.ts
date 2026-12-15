interface CachedElementAudio {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
}

const elementAudioMap = new WeakMap<HTMLVideoElement, CachedElementAudio>();
const loadedWorkletContexts = new WeakSet<AudioContext>();

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export class KaraokeAudioEngine {
  private ctx: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private attachedVideo: HTMLVideoElement | null = null;

  private dryGain: GainNode | null = null;
  private karaokeGain: GainNode | null = null;
  private crossfadeBus: GainNode | null = null;
  private pitchNode: AudioWorkletNode | null = null;
  private masterGain: GainNode | null = null;
  private auxNodes: AudioNode[] = [];

  private currentGuideVocal = 0.0;
  private currentBypassVocalReduction = false;
  private currentKeyShift = 0;
  private currentVolume = 1.0;

  get isUnlocked(): boolean {
    return this.ctx !== null && this.ctx.state === "running";
  }

  async unlock(): Promise<void> {
    if (!this.ctx) {
      return;
    }
    if (this.ctx.state === "suspended") {
      await this.ctx.resume();
    }
  }

  async attach(video: HTMLVideoElement): Promise<void> {
    if (this.attachedVideo === video && this.ctx && this.masterGain) {
      await this.unlock();
      return;
    }

    // Clean up any previous graph owned by this engine instance
    this.disconnectGraph();

    let cached = elementAudioMap.get(video);
    if (!cached || cached.ctx.state === "closed") {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ latencyHint: "interactive" });
      const source = ctx.createMediaElementSource(video);
      cached = { ctx, source };
      elementAudioMap.set(video, cached);
    }

    const { ctx, source } = cached;
    this.ctx = ctx;
    this.source = source;
    this.attachedVideo = video;

    // Build stereo graph:
    // 1. Dry stereo path -> dryGain
    const dryGain = ctx.createGain();

    // 2. Mid-Side (L - R) vocal-removal path + 180Hz lowpass bass-retention sum -> karaokeGain
    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);

    // L - R for Left channel, R - L for Right channel (preserves stereo image while removing center vocals)
    const lPlusToLeft = ctx.createGain();
    lPlusToLeft.gain.value = 0.707;
    const rMinusToLeft = ctx.createGain();
    rMinusToLeft.gain.value = -0.707;

    const rPlusToRight = ctx.createGain();
    rPlusToRight.gain.value = 0.707;
    const lMinusToRight = ctx.createGain();
    lMinusToRight.gain.value = -0.707;

    // 180Hz lowpass bass retention from mono sum 0.5 * (L + R)
    const monoBassSum = ctx.createGain();
    monoBassSum.gain.value = 0.5;
    const bassLowpass = ctx.createBiquadFilter();
    bassLowpass.type = "lowpass";
    bassLowpass.frequency.value = 180;
    bassLowpass.Q.value = 0.707;

    const karaokeGain = ctx.createGain();
    const crossfadeBus = ctx.createGain();
    const masterGain = ctx.createGain();
    masterGain.gain.value = this.currentVolume;

    // Wire source -> dryGain -> crossfadeBus
    source.connect(dryGain);
    dryGain.connect(crossfadeBus);

    // Wire source -> splitter -> Mid-Side + Bass -> merger -> karaokeGain -> crossfadeBus
    source.connect(splitter);

    splitter.connect(lPlusToLeft, 0);
    splitter.connect(rMinusToLeft, 1);
    lPlusToLeft.connect(merger, 0, 0);
    rMinusToLeft.connect(merger, 0, 0);

    splitter.connect(rPlusToRight, 1);
    splitter.connect(lMinusToRight, 0);
    rPlusToRight.connect(merger, 0, 1);
    lMinusToRight.connect(merger, 0, 1);

    splitter.connect(monoBassSum, 0);
    splitter.connect(monoBassSum, 1);
    monoBassSum.connect(bassLowpass);
    bassLowpass.connect(merger, 0, 0);
    bassLowpass.connect(merger, 0, 1);

    merger.connect(karaokeGain);
    karaokeGain.connect(crossfadeBus);

    this.dryGain = dryGain;
    this.karaokeGain = karaokeGain;
    this.crossfadeBus = crossfadeBus;
    this.masterGain = masterGain;
    this.auxNodes = [
      splitter,
      merger,
      lPlusToLeft,
      rMinusToLeft,
      rPlusToRight,
      lMinusToRight,
      monoBassSum,
      bassLowpass,
    ];

    // Load PitchShift AudioWorkletNode if supported
    let pitchNode: AudioWorkletNode | null = null;
    if (ctx.audioWorklet) {
      try {
        if (!loadedWorkletContexts.has(ctx)) {
          await ctx.audioWorklet.addModule("/pitch-shift-worklet.js");
          loadedWorkletContexts.add(ctx);
        }
        pitchNode = new AudioWorkletNode(ctx, "pitch-shift-processor", {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          parameterData: {
            semitones: clamp(this.currentKeyShift, -6, 6),
          },
        });
      } catch (err) {
        console.warn("Failed to initialize pitch-shift-processor worklet; bypassing pitch shift.", err);
        pitchNode = null;
      }
    }

    this.pitchNode = pitchNode;
    if (pitchNode) {
      crossfadeBus.connect(pitchNode);
      pitchNode.connect(masterGain);
    } else {
      crossfadeBus.connect(masterGain);
    }
    masterGain.connect(ctx.destination);

    // Apply cached DSP parameters
    this.applyGuideVocal();
    this.applyKeyShift();
    this.setVolume(this.currentVolume);

    await this.unlock();
  }

  setGuideVocal(level: number, bypassVocalReduction = false): void {
    this.currentGuideVocal = clamp(Number.isFinite(level) ? level : 0, 0, 1);
    this.currentBypassVocalReduction = Boolean(bypassVocalReduction);
    this.applyGuideVocal();
  }

  private applyGuideVocal(): void {
    if (!this.ctx || !this.dryGain || !this.karaokeGain) {
      return;
    }
    const now = this.ctx.currentTime;
    if (this.currentBypassVocalReduction) {
      this.dryGain.gain.setTargetAtTime(1.0, now, 0.015);
      this.karaokeGain.gain.setTargetAtTime(0.0, now, 0.015);
      return;
    }
    const g = this.currentGuideVocal;
    this.dryGain.gain.setTargetAtTime(g, now, 0.015);
    this.karaokeGain.gain.setTargetAtTime(1.0 - g, now, 0.015);
  }

  setKeyShift(semitones: number): void {
    const clamped = clamp(Math.round(Number.isFinite(semitones) ? semitones : 0), -6, 6);
    this.currentKeyShift = clamped;
    this.applyKeyShift();
  }

  private applyKeyShift(): void {
    if (!this.ctx || !this.pitchNode) {
      return;
    }
    const param = this.pitchNode.parameters.get("semitones");
    if (param) {
      param.setValueAtTime(this.currentKeyShift, this.ctx.currentTime);
    }
  }

  setTempo(video: HTMLVideoElement, tempo: number): void {
    const clamped = clamp(Number.isFinite(tempo) ? tempo : 1.0, 0.75, 1.25);
    const v = video as HTMLVideoElement & {
      preservesPitch?: boolean;
      mozPreservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    v.preservesPitch = true;
    v.mozPreservesPitch = true;
    v.webkitPreservesPitch = true;
    if (Math.abs(video.playbackRate - clamped) > 0.001) {
      video.playbackRate = clamped;
    }
  }

  setVolume(volume: number): void {
    const clamped = clamp(Number.isFinite(volume) ? volume : 1.0, 0, 1);
    this.currentVolume = clamped;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.015);
    }
  }

  private disconnectGraph(): void {
    if (this.source) {
      try {
        if (this.dryGain) this.source.disconnect(this.dryGain);
      } catch {
        // Ignore if not connected
      }
      if (this.auxNodes.length > 0) {
        try {
          this.source.disconnect(this.auxNodes[0]);
        } catch {
          // Ignore if not connected
        }
      }
    }

    for (const node of [
      this.dryGain,
      this.karaokeGain,
      this.crossfadeBus,
      this.pitchNode,
      this.masterGain,
      ...this.auxNodes,
    ]) {
      if (node) {
        try {
          node.disconnect();
        } catch {
          // Ignore already disconnected nodes
        }
      }
    }

    this.dryGain = null;
    this.karaokeGain = null;
    this.crossfadeBus = null;
    this.pitchNode = null;
    this.masterGain = null;
    this.auxNodes = [];
  }

  dispose(): void {
    this.disconnectGraph();
    this.attachedVideo = null;
    this.source = null;
    this.ctx = null;
  }
}
