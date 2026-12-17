interface CachedElementAudio {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
}

const elementAudioMap = new WeakMap<HTMLVideoElement, CachedElementAudio>();
const loadedWorkletContexts = new WeakSet<AudioContext>();

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function applyPreservesPitch(
  el: HTMLMediaElement,
  playbackRate: number,
): void {
  const media = el as HTMLMediaElement & {
    preservesPitch?: boolean;
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  media.preservesPitch = true;
  media.mozPreservesPitch = true;
  media.webkitPreservesPitch = true;
  if (Math.abs(el.playbackRate - playbackRate) > 0.001) {
    el.playbackRate = playbackRate;
  }
}

function loadDualAudioElement(
  url: string,
  playbackRate: number,
): Promise<HTMLAudioElement> {
  return new Promise((resolve, reject) => {
    const audio = document.createElement("audio");
    audio.crossOrigin = "anonymous";
    audio.preload = "auto";
    applyPreservesPitch(audio, playbackRate);

    let settled = false;
    const cleanupListeners = () => {
      audio.removeEventListener("loadedmetadata", onReady);
      audio.removeEventListener("canplay", onReady);
      audio.removeEventListener("error", onError);
    };

    const onReady = () => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      resolve(audio);
    };

    const onError = () => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      reject(new Error(`Failed to load audio stem: ${url}`));
    };

    audio.addEventListener("loadedmetadata", onReady);
    audio.addEventListener("canplay", onReady);
    audio.addEventListener("error", onError);

    audio.src = url;
    audio.load();

    if (audio.readyState >= 1) {
      onReady();
    }
  });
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
  private recordDest: MediaStreamAudioDestinationNode | null = null;
  private auxNodes: AudioNode[] = [];

  // Phase 3 HD Dual-Stem state
  private instAudio: HTMLAudioElement | null = null;
  private vocAudio: HTMLAudioElement | null = null;
  private instSource: MediaElementAudioSourceNode | null = null;
  private vocSource: MediaElementAudioSourceNode | null = null;
  private instGain: GainNode | null = null;
  private vocGain: GainNode | null = null;
  private dualStemActive = false;
  private dualStemEpoch = 0;

  private currentGuideVocal = 0.0;
  private currentBypassVocalReduction = false;
  private currentKeyShift = 0;
  private currentVolume = 1.0;

  get isUnlocked(): boolean {
    return this.ctx !== null && this.ctx.state === "running";
  }

  get isDualStemActive(): boolean {
    return this.dualStemActive;
  }

  getRecordStream(): MediaStream | null {
    if (!this.ctx || !this.masterGain) {
      return null;
    }
    if (!this.recordDest) {
      this.recordDest = this.ctx.createMediaStreamDestination();
      this.masterGain.connect(this.recordDest);
    }
    return this.recordDest.stream;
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
    this.cleanupDualStemNodes();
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

    // 2. Phase-coherent 3-band Mid-Side vocal-removal path -> karaokeGain:
    //    - In-phase Side (L - R) highpassed at 150Hz sent equally to L and R (avoids 180-deg speaker cancellation of mids)
    //    - Balanced Mid (0.5*(L + R)) low-bass (<150Hz) and high-air (>5500Hz) bands only (cuts vocal fundamental/formant core)
    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);

    const lSide = ctx.createGain();
    lSide.gain.value = 0.707;
    const rSide = ctx.createGain();
    rSide.gain.value = -0.707;
    const sideBus = ctx.createGain();
    sideBus.gain.value = 1.0;
    const sideHighpass = ctx.createBiquadFilter();
    sideHighpass.type = "highpass";
    sideHighpass.frequency.value = 150;
    sideHighpass.Q.value = 0.707;

    const monoMid = ctx.createGain();
    monoMid.gain.value = 0.5;

    const bassLowpass = ctx.createBiquadFilter();
    bassLowpass.type = "lowpass";
    bassLowpass.frequency.value = 150;
    bassLowpass.Q.value = 0.707;
    const bassGain = ctx.createGain();
    bassGain.gain.value = 0.55;

    const airHighpass = ctx.createBiquadFilter();
    airHighpass.type = "highpass";
    airHighpass.frequency.value = 5500;
    airHighpass.Q.value = 0.707;
    const airGain = ctx.createGain();
    airGain.gain.value = 0.55;

    const karaokeGain = ctx.createGain();
    const crossfadeBus = ctx.createGain();
    const masterGain = ctx.createGain();
    masterGain.gain.value = this.currentVolume;

    // Wire source -> dryGain -> crossfadeBus
    source.connect(dryGain);
    dryGain.connect(crossfadeBus);

    // Wire source -> splitter -> phase-coherent 3-band Mid-Side -> merger -> karaokeGain -> crossfadeBus
    source.connect(splitter);

    splitter.connect(lSide, 0);
    splitter.connect(rSide, 1);
    lSide.connect(sideBus);
    rSide.connect(sideBus);
    sideBus.connect(sideHighpass);
    sideHighpass.connect(merger, 0, 0);
    sideHighpass.connect(merger, 0, 1);

    splitter.connect(monoMid, 0);
    splitter.connect(monoMid, 1);

    monoMid.connect(bassLowpass);
    bassLowpass.connect(bassGain);
    bassGain.connect(merger, 0, 0);
    bassGain.connect(merger, 0, 1);

    monoMid.connect(airHighpass);
    airHighpass.connect(airGain);
    airGain.connect(merger, 0, 0);
    airGain.connect(merger, 0, 1);

    merger.connect(karaokeGain);
    karaokeGain.connect(crossfadeBus);

    this.dryGain = dryGain;
    this.karaokeGain = karaokeGain;
    this.crossfadeBus = crossfadeBus;
    this.masterGain = masterGain;
    this.auxNodes = [
      splitter,
      merger,
      lSide,
      rSide,
      sideBus,
      sideHighpass,
      monoMid,
      bassLowpass,
      bassGain,
      airHighpass,
      airGain,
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

  async enableDualStems(
    instrumentalUrl: string,
    vocalsUrl: string,
    video: HTMLVideoElement,
  ): Promise<void> {
    if (!this.ctx || !this.crossfadeBus || this.attachedVideo !== video) {
      await this.attach(video);
    }
    const ctx = this.ctx;
    const crossfadeBus = this.crossfadeBus;
    if (!ctx || !crossfadeBus) {
      throw new Error("AudioContext not initialized");
    }

    const epoch = ++this.dualStemEpoch;
    const rate = clamp(Number.isFinite(video.playbackRate) ? video.playbackRate : 1.0, 0.75, 1.25);

    const [instAudio, vocAudio] = await Promise.all([
      loadDualAudioElement(instrumentalUrl, rate),
      loadDualAudioElement(vocalsUrl, rate),
    ]);

    if (epoch !== this.dualStemEpoch || this.ctx !== ctx || this.crossfadeBus !== crossfadeBus) {
      instAudio.pause();
      instAudio.src = "";
      vocAudio.pause();
      vocAudio.src = "";
      return;
    }

    this.cleanupDualStemNodes();

    const instSource = ctx.createMediaElementSource(instAudio);
    const vocSource = ctx.createMediaElementSource(vocAudio);
    const instGain = ctx.createGain();
    const vocGain = ctx.createGain();

    instGain.gain.value = 1.0;
    vocGain.gain.value = this.currentBypassVocalReduction ? 0.0 : this.currentGuideVocal;

    instSource.connect(instGain);
    instGain.connect(crossfadeBus);

    vocSource.connect(vocGain);
    vocGain.connect(crossfadeBus);

    this.instAudio = instAudio;
    this.vocAudio = vocAudio;
    this.instSource = instSource;
    this.vocSource = vocSource;
    this.instGain = instGain;
    this.vocGain = vocGain;
    this.dualStemActive = true;

    // Silence Stage 1 video audio cleanly
    video.muted = true;
    this.applyGuideVocal();

    const targetTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    instAudio.currentTime = targetTime;
    vocAudio.currentTime = targetTime;

    await this.unlock();
    if (!video.paused) {
      await Promise.allSettled([instAudio.play(), vocAudio.play()]);
    }
  }

  syncDualStems(video: HTMLVideoElement): void {
    if (!this.dualStemActive || !this.instAudio || !this.vocAudio) {
      return;
    }

    const targetRate = clamp(
      Number.isFinite(video.playbackRate) ? video.playbackRate : 1.0,
      0.75,
      1.25,
    );
    const targetTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;

    for (const audio of [this.instAudio, this.vocAudio]) {
      applyPreservesPitch(audio, targetRate);

      if (audio.readyState >= 1 && Math.abs(audio.currentTime - targetTime) > 0.045) {
        audio.currentTime = targetTime;
      }

      if (video.paused) {
        if (!audio.paused) {
          audio.pause();
        }
      } else if (audio.paused) {
        void audio.play().catch(() => {});
      }
    }
  }

  disableDualStems(video: HTMLVideoElement): void {
    this.dualStemEpoch += 1;
    this.dualStemActive = false;
    this.cleanupDualStemNodes();
    video.muted = false;
    this.applyGuideVocal();
  }

  private cleanupDualStemNodes(): void {
    for (const audio of [this.instAudio, this.vocAudio]) {
      if (audio) {
        try {
          audio.pause();
          audio.removeAttribute("src");
          audio.load();
        } catch {
          // Ignore cleanup errors
        }
      }
    }
    for (const node of [this.instSource, this.vocSource, this.instGain, this.vocGain]) {
      if (node) {
        try {
          node.disconnect();
        } catch {
          // Ignore already disconnected nodes
        }
      }
    }
    this.instAudio = null;
    this.vocAudio = null;
    this.instSource = null;
    this.vocSource = null;
    this.instGain = null;
    this.vocGain = null;
  }

  setGuideVocal(level: number, bypassVocalReduction = false): void {
    this.currentGuideVocal = clamp(Number.isFinite(level) ? level : 0, 0, 1);
    this.currentBypassVocalReduction = Boolean(bypassVocalReduction);
    this.applyGuideVocal();
  }

  private applyGuideVocal(): void {
    if (!this.ctx) {
      return;
    }
    const now = this.ctx.currentTime;

    if (this.dualStemActive && this.instGain && this.vocGain) {
      // Keep Stage 1 paths zeroed in HD dual-stem mode
      if (this.dryGain) this.dryGain.gain.setTargetAtTime(0.0, now, 0.015);
      if (this.karaokeGain) this.karaokeGain.gain.setTargetAtTime(0.0, now, 0.015);
      this.instGain.gain.setTargetAtTime(1.0, now, 0.015);
      this.vocGain.gain.setTargetAtTime(
        this.currentBypassVocalReduction ? 0.0 : this.currentGuideVocal,
        now,
        0.015,
      );
      return;
    }

    if (!this.dryGain || !this.karaokeGain) {
      return;
    }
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
    applyPreservesPitch(video, clamped);
    if (this.dualStemActive) {
      this.syncDualStems(video);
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
    this.recordDest = null;
    this.auxNodes = [];
  }

  dispose(): void {
    if (this.attachedVideo) {
      this.attachedVideo.muted = false;
    }
    this.dualStemEpoch += 1;
    this.dualStemActive = false;
    this.cleanupDualStemNodes();
    this.disconnectGraph();
    this.attachedVideo = null;
    this.source = null;
    this.ctx = null;
  }
}
