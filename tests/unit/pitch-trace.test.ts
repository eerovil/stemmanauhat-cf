import { expect, it, vi } from "vitest";
import { PitchTrace } from "../../src/client/player/trace";
import { parseTiming, passesOf } from "../../src/client/player/timing";
import type { Score } from "../../src/client/player/score";

vi.mock("../../src/client/player/pitch", () => ({ pitchMap: () => [] }));

it("delivers the aligned time and a single reset after a seek, loop or skipped run boundary", () => {
  const trace = new PitchTrace("", { replaceChildren() {} } as unknown as SVGGElement,
    { setAttribute() {} } as unknown as SVGCircleElement);
  const score = { singingStaff: () => null, xAt: () => null } as unknown as Score;
  const timing = parseTiming({ version: 1, duration: 4, measures: 1,
    points: [[0, 0, 0], [2, 0, 4], [2, 0, 0], [4, 0, 4]] });
  trace.reset(passesOf(timing));
  const read = vi.fn((_aligned: number, _fresh: boolean) => null);
  const step = (time: number, frame: number) => trace.follow(score, timing, 0, time, 1, frame, read);
  step(1, 40);
  expect(read).toHaveBeenLastCalledWith(.7, true);
  trace.redraw(score, timing, 0);
  step(1.04, 80);
  trace.pause();
  step(1.6, 90);
  step(1.64, 120);
  step(.5, 160);
  step(2.01, 200);
  step(2.4, 240);
  step(2.44, 280);
  expect(read.mock.calls.map(c => c[1])).toEqual([true, false, true, true, true, false]);
});
