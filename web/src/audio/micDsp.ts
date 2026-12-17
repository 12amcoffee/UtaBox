import type { MicMode } from "../types";
import { detectPitchYin, PitchSmoother, type PitchFrame } from "./pitchDetector";

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Generates a procedural stereo exponential-decay impulse response for warm vocal hall reverb.
 */
function createStereoReverbImpulse(
  ctx: AudioContext,
  durationSec = 1.45,
  decayRate = 3.2,
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const impulse = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch += 1) {
    const channelData = impulse.getChannelData(ch);
    for (let i = 0; i < length; i += 1) {
      const t = i / sampleRate;
      // Smooth early-reflection fade-in over first 12ms followed by exponential tail
      const attack = Math.min(1, t / 0.012);
      const env = attack * Math.exp(-decayRate * t);
      const noise = Math.random() * 2 - 1;
      channelData[i] = noise * env * 0.35;
    }
  }
  return impulse;
}

export class KaraokeMicEngine {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private hpf: BiquadFilterNode | null = null;
  private analyser: AnalyserNode | null = null;
  private timeDomainBuf: Float32Array<ArrayBuffer> | null = null;

  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private monitorMasterGain: GainNode | null = null;
  private recordBus: GainNode | null = null;
  private recordDest: MediaStreamAudioDestinationNode | null = null;
  private auxNodes: AudioNode[] = [];
  private pitchSmoother = new PitchSmoother();

  private active = false;
  private mode: MicMode = "direct";
  private micVolume = 0.85;
  private reverbMix = 0.25;

  get isActive(): boolean {
    return this.active;
  }

  async listDevices(): Promise<MediaDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) {
      return [];
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === "audioinput");
  }

  async start(deviceId?: string): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone capture is not supported in this browser");
    }

    // Stop any previous active mic stream cleanly first
    this.stop();

    const baseAudioConstraints: MediaTrackConstraints = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    };

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId
          ? { ...baseAudioConstraints, deviceId: { exact: deviceId } }
          : baseAudioConstraints,
      });
    } catch (err) {
      if (deviceId) {
        // Fallback if specific deviceId is no longer available
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { ...baseAudioConstraints, deviceId: { ideal: deviceId } },
        });
      } else {
        throw err;
      }
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx =
      this.ctx && this.ctx.state !== "closed"
        ? this.ctx
        : new AudioCtx({ latencyHint: "interactive" });

    if (ctx.state === "suspended") {
      await ctx.resume();
    }

    const source = ctx.createMediaStreamSource(stream);

    // 85Hz high-pass filter to eliminate rumble/plosives
    const hpf = ctx.createBiquadFilter();
    hpf.type = "highpass";
    hpf.frequency.value = 85;
    hpf.Q.value = 0.707;

    // 1. Pitch detection branch -> AnalyserNode (fftSize = 2048)
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0;

    // 2. Monitoring branch -> Dry + Parallel Reverb/Slapback Delay -> monitorMasterGain -> destination
    const dryGain = ctx.createGain();
    const wetGain = ctx.createGain();
    const monitorMasterGain = ctx.createGain();
    const recordBus = ctx.createGain();
    recordBus.gain.value = 1.0;
    const recordDest = ctx.createMediaStreamDestination();

    // Parallel stereo hall reverb
    const convolver = ctx.createConvolver();
    convolver.buffer = createStereoReverbImpulse(ctx);
    const reverbLevel = ctx.createGain();
    reverbLevel.gain.value = 0.65;

    // Parallel 140ms slapback delay with 3.5kHz lowpass & 0.22 feedback
    const delay = ctx.createDelay(1.0);
    delay.delayTime.value = 0.14;
    const delayLowpass = ctx.createBiquadFilter();
    delayLowpass.type = "lowpass";
    delayLowpass.frequency.value = 3500;
    delayLowpass.Q.value = 0.707;
    const delayFeedback = ctx.createGain();
    delayFeedback.gain.value = 0.22;
    const delayLevel = ctx.createGain();
    delayLevel.gain.value = 0.35;

    source.connect(hpf);
    hpf.connect(analyser);

    // Dry path
    hpf.connect(dryGain);
    dryGain.connect(monitorMasterGain);
    dryGain.connect(recordBus);

    // Wet reverb path
    hpf.connect(convolver);
    convolver.connect(reverbLevel);
    reverbLevel.connect(wetGain);

    // Wet slapback echo path
    hpf.connect(delay);
    delay.connect(delayLowpass);
    delayLowpass.connect(delayFeedback);
    delayFeedback.connect(delay);
    delayLowpass.connect(delayLevel);
    delayLevel.connect(wetGain);

    wetGain.connect(monitorMasterGain);
    wetGain.connect(recordBus);
    recordBus.connect(recordDest);
    monitorMasterGain.connect(ctx.destination);

    this.ctx = ctx;
    this.stream = stream;
    this.source = source;
    this.hpf = hpf;
    this.analyser = analyser;
    this.timeDomainBuf = new Float32Array(analyser.fftSize);
    this.dryGain = dryGain;
    this.wetGain = wetGain;
    this.monitorMasterGain = monitorMasterGain;
    this.recordBus = recordBus;
    this.recordDest = recordDest;
    this.auxNodes = [convolver, reverbLevel, delay, delayLowpass, delayFeedback, delayLevel];
    this.active = true;

    this.applyReverbMix();
    this.applyMonitorGain();
  }

  setMode(mode: MicMode): void {
    this.mode = mode;
    this.applyMonitorGain();
  }

  setMicVolume(vol: number): void {
    this.micVolume = clamp(Number.isFinite(vol) ? vol : 0.85, 0, 1.2);
    this.applyMonitorGain();
  }

  setReverbMix(mix: number): void {
    this.reverbMix = clamp(Number.isFinite(mix) ? mix : 0.25, 0, 1);
    this.applyReverbMix();
  }

  private applyMonitorGain(): void {
    if (!this.ctx || !this.monitorMasterGain) {
      return;
    }
    // External Mixer Mode: STRICTLY zero speaker passthrough to avoid feedback/double-monitoring
    const targetGain = this.mode === "mixer" ? 0.0 : this.micVolume;
    this.monitorMasterGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.015);
  }

  private applyReverbMix(): void {
    if (!this.ctx || !this.dryGain || !this.wetGain) {
      return;
    }
    const now = this.ctx.currentTime;
    const mix = this.reverbMix;
    this.dryGain.gain.setTargetAtTime(1.0 - mix * 0.2, now, 0.015);
    this.wetGain.gain.setTargetAtTime(mix * 0.7, now, 0.015);
  }

  getRecordStream(): MediaStream | null {
    return this.active && this.recordDest ? this.recordDest.stream : null;
  }

  getCurrentPitch(): PitchFrame | null {
    if (!this.active || !this.analyser || !this.timeDomainBuf || !this.ctx) {
      return null;
    }
    this.analyser.getFloatTimeDomainData(this.timeDomainBuf);
    const raw = detectPitchYin(
      this.timeDomainBuf,
      this.ctx.sampleRate,
      this.pitchSmoother.getLastMidi(),
    );
    return this.pitchSmoother.push(raw);
  }

  stop(): void {
    this.active = false;
    this.pitchSmoother.reset();
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    for (const node of [
      this.source,
      this.hpf,
      this.analyser,
      this.dryGain,
      this.wetGain,
      this.monitorMasterGain,
      this.recordBus,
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
    this.source = null;
    this.hpf = null;
    this.analyser = null;
    this.timeDomainBuf = null;
    this.dryGain = null;
    this.wetGain = null;
    this.monitorMasterGain = null;
    this.recordBus = null;
    this.recordDest = null;
    this.auxNodes = [];
  }
}
