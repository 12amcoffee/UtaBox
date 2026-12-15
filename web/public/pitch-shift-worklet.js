/**
 * Stereo dual-grain Hann-windowed overlap-add delay-line pitch shifter.
 * Registered as "pitch-shift-processor" with AudioParam "semitones" in [-6, 6].
 */
const BUFFER_SIZE = 8192;
const BUFFER_MASK = BUFFER_SIZE - 1;
const GRAIN_SIZE = 2048;
const MIN_DELAY = 64;
const HANN_TABLE_SIZE = 2048;

class PitchShiftProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      {
        name: "semitones",
        defaultValue: 0,
        minValue: -6,
        maxValue: 6,
        automationRate: "k-rate",
      },
    ];
  }

  constructor() {
    super();
    this.bufferL = new Float32Array(BUFFER_SIZE);
    this.bufferR = new Float32Array(BUFFER_SIZE);
    this.hannTable = new Float32Array(HANN_TABLE_SIZE + 1);
    for (let i = 0; i <= HANN_TABLE_SIZE; i += 1) {
      this.hannTable[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / HANN_TABLE_SIZE));
    }
    this.writeIndex = 0;
    this.phaseA = 0;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) {
      return true;
    }

    const outL = output[0];
    const outR = output.length > 1 ? output[1] : null;
    const blockSize = outL.length;

    if (!input || input.length === 0) {
      outL.fill(0);
      if (outR) outR.fill(0);
      return true;
    }

    const inL = input[0];
    const inR = input.length > 1 ? input[1] : inL;

    const semitonesParam = parameters.semitones;
    const rawSemitones = semitonesParam && semitonesParam.length > 0 ? semitonesParam[0] : 0;
    const semitones = Math.max(-6, Math.min(6, rawSemitones));

    const bufL = this.bufferL;
    const bufR = this.bufferR;
    const hann = this.hannTable;
    let writeIdx = this.writeIndex;

    // Bit-transparent passthrough when semitones ~ 0, while keeping delay buffers warm
    if (Math.abs(semitones) < 0.01) {
      for (let i = 0; i < blockSize; i += 1) {
        const sL = inL[i];
        const sR = inR[i];
        bufL[writeIdx] = sL;
        bufR[writeIdx] = sR;
        writeIdx = (writeIdx + 1) & BUFFER_MASK;
        outL[i] = sL;
        if (outR) {
          outR[i] = sR;
        }
      }
      this.writeIndex = writeIdx;
      return true;
    }

    const pitchRatio = Math.pow(2, semitones / 12);
    const phaseDelta = (1 - pitchRatio) / GRAIN_SIZE;
    let phaseA = this.phaseA;

    for (let i = 0; i < blockSize; i += 1) {
      const sL = inL[i];
      const sR = inR[i];
      bufL[writeIdx] = sL;
      bufR[writeIdx] = sR;

      let phaseB = phaseA + 0.5;
      if (phaseB >= 1) phaseB -= 1;

      const delayA = MIN_DELAY + phaseA * GRAIN_SIZE;
      const delayB = MIN_DELAY + phaseB * GRAIN_SIZE;

      const readPosA = writeIdx - delayA;
      const readPosB = writeIdx - delayB;

      const idxA0 = Math.floor(readPosA);
      const fracA = readPosA - idxA0;
      const wrappedA0 = idxA0 & BUFFER_MASK;
      const wrappedA1 = (idxA0 + 1) & BUFFER_MASK;

      const idxB0 = Math.floor(readPosB);
      const fracB = readPosB - idxB0;
      const wrappedB0 = idxB0 & BUFFER_MASK;
      const wrappedB1 = (idxB0 + 1) & BUFFER_MASK;

      const wIdxA = (phaseA * HANN_TABLE_SIZE) | 0;
      const wIdxB = (phaseB * HANN_TABLE_SIZE) | 0;
      const winA = hann[wIdxA];
      const winB = hann[wIdxB];

      const sampleLA = bufL[wrappedA0] + (bufL[wrappedA1] - bufL[wrappedA0]) * fracA;
      const sampleLB = bufL[wrappedB0] + (bufL[wrappedB1] - bufL[wrappedB0]) * fracB;
      outL[i] = sampleLA * winA + sampleLB * winB;

      if (outR) {
        const sampleRA = bufR[wrappedA0] + (bufR[wrappedA1] - bufR[wrappedA0]) * fracA;
        const sampleRB = bufR[wrappedB0] + (bufR[wrappedB1] - bufR[wrappedB0]) * fracB;
        outR[i] = sampleRA * winA + sampleRB * winB;
      }

      phaseA += phaseDelta;
      if (phaseA >= 1) {
        phaseA -= 1;
      } else if (phaseA < 0) {
        phaseA += 1;
      }

      writeIdx = (writeIdx + 1) & BUFFER_MASK;
    }

    this.writeIndex = writeIdx;
    this.phaseA = phaseA;
    return true;
  }
}

registerProcessor("pitch-shift-processor", PitchShiftProcessor);
