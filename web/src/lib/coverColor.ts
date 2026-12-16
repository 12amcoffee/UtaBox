// Derives a mid-tone, solid accent colour from a song's cover art.
// The extraction is intentionally best-effort: every failure (CORS-tainted
// canvas, missing image, timeout, colourless artwork) falls back to the
// existing warm accent token so the lyric overlay never breaks.

export const FALLBACK_COVER_ACCENT = "#ff9a87";

const SAMPLE_SIZE = 32;
const LOAD_TIMEOUT_MS = 8000;
const HISTOGRAM_BINS = 36;
const CLUSTER_HALF_WIDTH_DEG = 24;

const MIN_ALPHA = 0.5;
const MIN_LIGHTNESS = 0.06;
const MAX_LIGHTNESS = 0.92;
const MIN_SATURATION = 0.18;

const ACCENT_SATURATION_MIN = 0.5;
const ACCENT_SATURATION_MAX = 0.72;
const ACCENT_LIGHTNESS_MIN = 0.46;
const ACCENT_LIGHTNESS_MAX = 0.6;

interface HslSample {
  hue: number;
  saturation: number;
  lightness: number;
  weight: number;
}

const accentCache = new Map<string, Promise<string | null>>();

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Convert a 3- or 6-digit hex colour to an rgba() string for glows/shadows. */
export function hexToRgba(hex: string, alpha: number): string {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) {
    // Fall back to the warm token colour for unexpected non-hex input.
    return `rgba(255, 154, 135, ${clamp(alpha, 0, 1)})`;
  }

  let value = match[1];
  if (value.length === 3) {
    value = value
      .split("")
      .map((char) => char + char)
      .join("");
  }
  const int = parseInt(value, 16);
  return `rgba(${(int >> 16) & 255}, ${(int >> 8) & 255}, ${int & 255}, ${clamp(alpha, 0, 1)})`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const lightness = (max + min) / 2;

  if (delta === 0) {
    return [0, 0, lightness];
  }

  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  let hue: number;
  if (max === rn) {
    hue = 60 * (((gn - bn) / delta) % 6);
  } else if (max === gn) {
    hue = 60 * ((bn - rn) / delta + 2);
  } else {
    hue = 60 * ((rn - gn) / delta + 4);
  }
  if (hue < 0) hue += 360;

  return [hue, saturation, lightness];
}

function hslToHex(hue: number, saturation: number, lightness: number): string {
  const h = ((hue % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = lightness - c / 2;

  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) {
    r = c;
    g = x;
  } else if (h < 120) {
    r = x;
    g = c;
  } else if (h < 180) {
    g = c;
    b = x;
  } else if (h < 240) {
    g = x;
    b = c;
  } else if (h < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }

  const toHex = (channel: number) =>
    Math.round((channel + m) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hueDistance(a: number, b: number): number {
  const distance = Math.abs(a - b) % 360;
  return Math.min(distance, 360 - distance);
}

/**
 * Draw the image into a tiny canvas and return a solid mid-tone accent that
 * keeps the cover's dominant hue. Returns null when no chromatic pixels exist
 * or when the canvas cannot be read (for example a CORS-tainted image).
 */
function extractDominantAccent(image: HTMLImageElement): string | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE_SIZE;
    canvas.height = SAMPLE_SIZE;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;

    context.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    const data = context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;

    const histogram = new Array<number>(HISTOGRAM_BINS).fill(0);
    const samples: HslSample[] = [];

    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] / 255 < MIN_ALPHA) continue;
      const [hue, saturation, lightness] = rgbToHsl(data[i], data[i + 1], data[i + 2]);

      // Ignore transparent, near-black, near-white and washed-out pixels.
      if (lightness < MIN_LIGHTNESS || lightness > MAX_LIGHTNESS) continue;
      if (saturation < MIN_SATURATION) continue;

      // Favour saturated, mid-lightness pixels (avoid letting dark shadows or
      // blown-out highlights decide the hue).
      const midLightness = 1 - Math.abs(lightness - 0.5) * 2;
      const weight = saturation * (0.35 + 0.65 * midLightness);
      if (weight <= 0) continue;

      samples.push({ hue, saturation, lightness, weight });
      const bin = Math.min(
        HISTOGRAM_BINS - 1,
        Math.floor((hue / 360) * HISTOGRAM_BINS),
      );
      histogram[bin] += weight;
    }

    if (samples.length === 0) return null;

    // Smooth across neighbouring hue bins so a narrow noisy spike does not win.
    let bestBin = -1;
    let bestScore = 0;
    for (let bin = 0; bin < HISTOGRAM_BINS; bin++) {
      const at = (offset: number) =>
        histogram[(bin + offset + HISTOGRAM_BINS) % HISTOGRAM_BINS] ?? 0;
      const score =
        histogram[bin] +
        0.6 * (at(-1) + at(1)) +
        0.3 * (at(-2) + at(2));
      if (score > bestScore) {
        bestScore = score;
        bestBin = bin;
      }
    }
    if (bestBin < 0 || bestScore <= 0) return null;

    const peakHue = ((bestBin + 0.5) / HISTOGRAM_BINS) * 360;

    // Saturation-weighted circular mean of the hues inside the winning cluster.
    let sinSum = 0;
    let cosSum = 0;
    let saturationSum = 0;
    let lightnessSum = 0;
    let clusterWeight = 0;
    for (const sample of samples) {
      if (hueDistance(sample.hue, peakHue) > CLUSTER_HALF_WIDTH_DEG) continue;
      const angle = (sample.hue * Math.PI) / 180;
      sinSum += Math.sin(angle) * sample.saturation;
      cosSum += Math.cos(angle) * sample.saturation;
      saturationSum += sample.saturation * sample.weight;
      lightnessSum += sample.lightness * sample.weight;
      clusterWeight += sample.weight;
    }
    if (clusterWeight <= 0) return null;

    const hue = ((Math.atan2(sinSum, cosSum) * 180) / Math.PI + 360) % 360;
    const saturation = clamp(
      saturationSum / clusterWeight,
      ACCENT_SATURATION_MIN,
      ACCENT_SATURATION_MAX,
    );
    const lightness = clamp(
      lightnessSum / clusterWeight,
      ACCENT_LIGHTNESS_MIN,
      ACCENT_LIGHTNESS_MAX,
    );

    return hslToHex(hue, saturation, lightness);
  } catch {
    return null;
  }
}

function loadAndExtract(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    if (
      typeof window === "undefined" ||
      typeof document === "undefined" ||
      typeof Image === "undefined"
    ) {
      resolve(null);
      return;
    }

    const image = new Image();
    let settled = false;
    let timer: number | undefined;

    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      resolve(value);
    };

    image.crossOrigin = "anonymous";
    image.referrerPolicy = "no-referrer";
    image.decoding = "async";
    image.onload = () => finish(extractDominantAccent(image) ?? FALLBACK_COVER_ACCENT);
    image.onerror = () => finish(null);

    timer = window.setTimeout(() => finish(null), LOAD_TIMEOUT_MS);

    try {
      image.src = url;
    } catch {
      finish(null);
    }
  });
}

/**
 * Resolve a solid accent colour for the cover at `url`.
 * - Chromatic covers keep their dominant hue at a clamped mid-tone.
 * - Covers with no chromatic pixels (or an unreadable/CORS-tainted canvas)
 *   resolve FALLBACK_COVER_ACCENT.
 * - Load/timeout failures resolve null (callers should use the fallback).
 * Never rejects. Results are cached per URL for the lifetime of the module.
 */
export function extractCoverAccent(url: string | null | undefined): Promise<string | null> {
  const key = typeof url === "string" ? url.trim() : "";
  if (!key) return Promise.resolve(null);

  const cached = accentCache.get(key);
  if (cached) return cached;

  const pending = loadAndExtract(key).catch(() => null);
  accentCache.set(key, pending);
  return pending;
}
