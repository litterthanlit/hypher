import { describe, expect, it } from "vitest";
import { CHANNEL, channelFlow, CODE, type Flow, type Grid, markDistances, RIVER, riverFlow } from "./heroFlow";
import { BRIDGE, packPairs, PASSES } from "./heroMark";

const distances = markDistances();
const channel = channelFlow(distances);
const river = riverFlow(distances, channel);
const cell = (grid: Grid, x: number, y: number) =>
  Math.floor((y - grid.y) / grid.step) * grid.width + Math.floor((x - grid.x) / grid.step);
/** The fields at a point, filtered as the shader reads them. */
const read = (grid: Grid, flow: Flow, x: number, y: number) => {
  const [u, v] = [(x - grid.x) / grid.step - 0.5, (y - grid.y) / grid.step - 0.5];
  const at = Math.floor(v) * grid.width + Math.floor(u);
  const across = (field: Float32Array, from: number) => field[from] + (field[from + 1] - field[from]) * (u - Math.floor(u));
  const filtered = (field: Float32Array) => across(field, at) + (across(field, at + grid.width) - across(field, at)) * (v - Math.floor(v));
  return { thread: filtered(flow.thread), time: filtered(flow.time) };
};
const middle = (BRIDGE.top + BRIDGE.bottom) / 2;

describe("the current inside the mark", () => {
  it("runs along the walls: the top one is thread 0 and the bottom one thread 1, all the way through", () => {
    for (const [x, top, bottom] of [[60, 4.06, 94], [207, BRIDGE.top, BRIDGE.bottom], [360, 0, 90.565]]) {
      expect(read(CHANNEL, channel, x, top + 0.5).thread).toBeCloseTo(0, 1);
      expect(read(CHANNEL, channel, x, bottom - 0.5).thread).toBeCloseTo(1, 1);
    }
  });

  it("is about twice as fast in the bridge as in the block before it, because the bridge is about half as tall", () => {
    const speed = (x: number) => 20 / (read(CHANNEL, channel, x + 10, middle).time - read(CHANNEL, channel, x - 10, middle).time);
    expect(speed(207) / speed(60)).toBeGreaterThan(1.7);
    expect(speed(207) / speed(60)).toBeLessThan(2.1);
  });

  it("passes the bridge's ends and the far edge when the story says it does", () => {
    for (const [x, time] of [[BRIDGE.left, PASSES.bridge], [BRIDGE.right, PASSES.block], [428, PASSES.end]]) {
      expect(Math.abs(read(CHANNEL, channel, x, middle).time - time), `${x}`).toBeLessThan(4);
    }
  });
});

describe("the fields as textures", () => {
  it("read back to within a hundredth of a unit of travel time, and a thousandth of a thread", () => {
    const bytes = packPairs(channel.thread, channel.time, CODE.thread, CODE.time);
    const back = (at: number, code: { low: number; span: number }) => code.low + ((bytes[at] * 256 + bytes[at + 1]) / 65535) * code.span;
    for (const x of [20, 150, 207, 300, 400]) {
      const at = cell(CHANNEL, x, middle);
      expect(Math.abs(back(at * 4, CODE.thread) - channel.thread[at])).toBeLessThan(0.001);
      expect(Math.abs(back(at * 4 + 2, CODE.time) - channel.time[at])).toBeLessThan(0.01);
    }
  });
});

describe("the river around the mark", () => {
  it("parts: above the mark it is pushed up, below it down, and far away hardly at all", () => {
    expect(read(RIVER, river, 60, -6).thread).toBeGreaterThan(10); // the water here came from lower down, nearer the middle
    expect(read(RIVER, river, 60, 100).thread).toBeLessThan(-10);
    expect(Math.abs(read(RIVER, river, -150, 47).thread)).toBeLessThan(2);
    expect(Math.abs(read(RIVER, river, 220, -200).thread)).toBeLessThan(2);
  });

  it("carries the mark's own threads on through its left edge: a thread of water has one height on both sides of the wall", () => {
    for (const y of [20, 35, 50, 65, 80]) {
      expect(Math.abs(read(RIVER, river, -6, y).thread - read(RIVER, river, 6, y).thread), `${y}`).toBeLessThan(6);
      expect(Math.abs(read(RIVER, river, -6, y).time - read(RIVER, river, 6, y).time), `${y}`).toBeLessThan(8);
    }
  });

  it("leaves no water behind: nowhere is it much later than the front that passes it, not even in a dead corner", () => {
    for (const time of river.time) expect(time).toBeLessThanOrEqual(40);
    for (const x of [30, 100, 200, 300, 400]) {
      const front = read(CHANNEL, channel, x, middle).time;
      for (let y = 30; y <= 70; y += 5) expect(read(CHANNEL, channel, x, y).time - front, `${x},${y}`).toBeLessThan(42);
    }
  });

  it("has no hole or edge in it: neighbouring cells are never far apart, the last column included", () => {
    for (let at = 1; at < river.time.length; at++) {
      if (at % RIVER.width === 0) continue;
      expect(Number.isFinite(river.thread[at])).toBe(true);
      expect(Math.abs(river.thread[at] - river.thread[at - 1])).toBeLessThan(12);
    }
    const end = cell(RIVER, 606, 47);
    expect(river.time[end]).toBe(river.time[end - 1]);
  });
});
