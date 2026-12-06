/**
 * Pinch zoom on the score (#151): the note size a pinch gives, from a phone's two
 * fingers, a Mac trackpad's Ctrl+wheel or Safari's gesture events.
 */

/** The −/+ buttons' note sizes; a pinch stays between the first and the last (eeron-omat-taskit#345: down to 30 %). */
export const ZOOMS: readonly number[] = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2];

/** A wheel's line steps (Firefox) as pixels. */
const LINE_PX = 16;
/** How many pixels of Ctrl+wheel make the size e times bigger or smaller. */
const WHEEL_PX_PER_E = 100;

/** A wheel's movement in pixels, whichever unit the browser gave it in. */
export function wheelPixels(delta: number, mode: number): number {
  return mode === 1 ? delta * LINE_PX : delta;
}

/** How much one Ctrl+wheel step scales the size: up the wheel (a pinch out) is bigger. */
export function wheelScale(deltaY: number, mode: number): number {
  return Math.exp(-wheelPixels(deltaY, mode) / WHEEL_PX_PER_E);
}

/** The size where a pinch started times how far it spread, kept in [lo, hi] and to whole percents. */
export function pinchZoom(from: number, scale: number, lo: number, hi: number): number {
  const clamped = Math.min(hi, Math.max(lo, from * scale));
  return Math.round(clamped * 100) / 100;
}

/**
 * The −/+ buttons' next size from `zoom`, which a pinch may have left between two
 * of `sizes`: "+" goes to the next size above it, "−" to the next below.
 */
export function nextZoom(sizes: readonly number[], zoom: number, step: 1 | -1 | number): number {
  const eps = 1e-6;
  if (step > 0) return sizes.find((z) => z > zoom + eps) ?? sizes[sizes.length - 1]!;
  return [...sizes].reverse().find((z) => z < zoom - eps) ?? sizes[0]!;
}
