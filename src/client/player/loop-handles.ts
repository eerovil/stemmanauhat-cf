/**
 * The practice loop's handles on the score (eerovil/stemmanauhat-cf#152): the loop's bars are
 * shaded, with a handle at the start (its first bar), one at the end (its last bar) and one on
 * the area's bottom edge that moves the whole loop. Handles snap to whole play-throughs of bars
 * (player/timing.ts `passesOf`), the same steps as Säädöt's steppers.
 */
import type { Loop } from "./loop";
import type { Pass } from "./timing";

/** A drawn piece of a song bar, in the score's container pixels. */
export interface BarBox {
  measure: number;
  x0: number;
  x1: number;
  top: number;
  bottom: number;
}

export type Handle = "from" | "to" | "mid";

/** Where a handle stands: `x` is its line, `top`/`bottom` the height it covers. */
export interface Spot {
  x: number;
  top: number;
  bottom: number;
}

/** The middle handle's grip is this tall, centred on the area's bottom edge. */
export const MID_HANDLE = 34;
/** A start or end handle is this wide to touch. */
export const HANDLE_WIDTH = 44;
/** The shaded area reaches this far above and below its bars' staves. */
export const AREA_PAD = 6;

/** The song bar nearest a point: on its row first, then sideways. Null with nothing drawn. */
export function barNear(boxes: BarBox[], x: number, y: number): number | null {
  let best: { measure: number; d: number } | null = null;
  for (const b of boxes) {
    const dy = y < b.top ? b.top - y : y > b.bottom ? y - b.bottom : 0;
    const dx = x < b.x0 ? b.x0 - x : x > b.x1 ? x - b.x1 : 0;
    const d = dy * 1000 + dx;
    if (!best || d < best.d) best = { measure: b.measure, d };
  }
  return best ? best.measure : null;
}

/** The play-through of a song bar nearest `near` (a repeat plays the same bar twice). */
export function passOfMeasure(passes: Pass[], measure: number, near: number): number | null {
  let best: number | null = null;
  passes.forEach((p, i) => {
    if (p.measure === measure && (best === null || Math.abs(i - near) < Math.abs(best - near))) best = i;
  });
  return best;
}

/** The song bars a loop plays. */
export function measuresOf(passes: Pass[], loop: Loop): Set<number> {
  const out = new Set<number>();
  for (let i = loop.from; i <= loop.to; i++) {
    const p = passes[i];
    if (p) out.add(p.measure);
  }
  return out;
}

/**
 * Where the three handles go on the loop's boxes (in drawing order). The start sits at the left
 * edge of its first bar (`firstMeasure`, the loop's first play-through) and the end at the right
 * edge of its last (`lastMeasure`): across a repeat these need not be the first and last boxes
 * drawn. The middle sits on the bottom edge: halfway along the shaded bars in the one-line view
 * (never in a gap between them, as a loop over a repeat may shade bars apart), else centred
 * under the last bar. When the two ends stand at one place (a loop from bar 2 back over a
 * repeat to bar 1 ends on the line it starts on), the start takes the top half and the end the
 * bottom, so each can still be taken.
 */
export function handleSpots(boxes: BarBox[], firstMeasure: number, lastMeasure: number, oneLine: boolean): Record<Handle, Spot> | null {
  const first = boxes.find((b) => b.measure === firstMeasure);
  const last = boxes.filter((b) => b.measure === lastMeasure).pop();
  if (!first || !last) return null;
  const x = oneLine ? halfway(boxes) : (last.x0 + last.x1) / 2;
  const edge = last.bottom + AREA_PAD;
  const from = { x: first.x0, top: first.top - AREA_PAD, bottom: first.bottom + AREA_PAD };
  const to = { x: last.x1, top: last.top - AREA_PAD, bottom: last.bottom + AREA_PAD };
  if (Math.abs(from.x - to.x) < HANDLE_WIDTH && from.top < to.bottom && to.top < from.bottom) {
    const split = (Math.max(from.top, to.top) + Math.min(from.bottom, to.bottom)) / 2;
    from.bottom = split;
    to.top = split;
  }
  return { from, to, mid: { x, top: edge - MID_HANDLE / 2, bottom: edge + MID_HANDLE / 2 } };
}

/** The point halfway along the shaded bars of one line, counting only the shaded widths. */
function halfway(boxes: BarBox[]): number {
  const sorted = [...boxes].sort((a, b) => a.x0 - b.x0);
  let left = sorted.reduce((w, b) => w + (b.x1 - b.x0), 0) / 2;
  for (const b of sorted) {
    if (left <= b.x1 - b.x0) return b.x0 + left;
    left -= b.x1 - b.x0;
  }
  return sorted[sorted.length - 1]!.x1;
}

/**
 * The loop while a handle is dragged to play-through `at`. `start` is the loop now for an end's
 * handle, and the loop when the drag began for the middle one, taken at play-through `grab`. The start never passes the
 * end (nor the end the start), and the moved loop keeps its length inside the song's `count`.
 */
export function dragTo(which: Handle, start: Loop, at: number, grab: number, count: number): Loop {
  if (which === "from") return { from: Math.max(0, Math.min(at, start.to)), to: start.to };
  if (which === "to") return { from: start.from, to: Math.min(count - 1, Math.max(at, start.from)) };
  const shift = Math.max(-start.from, Math.min(count - 1 - start.to, at - grab));
  return { from: start.from + shift, to: start.to + shift };
}

/** Within this many pixels of the line's edge a dragged handle scrolls the one-line view along. */
export const EDGE = 40;
/** The fastest the line scrolls under a handle, in pixels a second. */
export const EDGE_SPEED = 600;

/**
 * How fast to scroll the one-line view, in pixels a second (negative: back), with a handle
 * held at `x` in a line shown from `left` to `right`. Faster the nearer the edge.
 */
export function edgeSpeed(x: number, left: number, right: number): number {
  if (x < left + EDGE) return -EDGE_SPEED * Math.min(1, (left + EDGE - x) / EDGE);
  if (x > right - EDGE) return EDGE_SPEED * Math.min(1, (x - (right - EDGE)) / EDGE);
  return 0;
}
