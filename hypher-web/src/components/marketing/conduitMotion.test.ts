import { describe, expect, it } from "vitest";
import {
  AMBIENT_PACE,
  EASE,
  ITEM_COUNT,
  JOURNEY,
  JOURNEY_END_MS,
  LOOP_MS,
  POSE_MS,
  SHARED,
  STAGGER_MS,
  STEPS,
  STREAM_B_AMBIENT_END,
  ambientDelayMs,
  ambientName,
  bezier,
  conduitCss,
  conduitKeyframes,
  css,
  delayMs,
  endOf,
  ITEM_RUN,
  itemDelayMs,
  itemStartMs,
  itemTimeMs,
  keyframes,
  runKeyframes,
  sharedDelayMs,
  tailScale,
  type Window,
} from "./conduitMotion";
import { AMBIENT } from "./conduitGeometry";
import { DEMO_CARRIED } from "./marketingHeroDemo";

const within = (time: number, w: Window) => time >= w.at && time < endOf(w);

describe("the loop", () => {
  it("is about ten seconds, and four items fit it evenly", () => {
    expect(LOOP_MS).toBeGreaterThanOrEqual(9000);
    expect(LOOP_MS).toBeLessThanOrEqual(14000);
    expect(ITEM_COUNT).toBe(DEMO_CARRIED.length);
    expect(STAGGER_MS * ITEM_COUNT).toBe(LOOP_MS);
    expect(LOOP_MS % STAGGER_MS).toBe(0);
  });

  it("starts items one stagger apart, in the order they are carried", () => {
    expect(Array.from({ length: ITEM_COUNT }, (_, i) => itemStartMs(i))).toEqual([0, 3000, 6000, 9000]);
  });

  it("knows where an item is in its journey, and wraps", () => {
    expect(itemTimeMs(0, 1900)).toBe(1900);
    expect(itemTimeMs(1, 1900)).toBe(1900 - STAGGER_MS + LOOP_MS);
    expect(itemTimeMs(0, LOOP_MS)).toBe(0);
    expect(itemTimeMs(2, 0)).toBe(LOOP_MS - 2 * STAGGER_MS);
  });
});

describe("the journey table", () => {
  it("lists its steps in the order they begin", () => {
    expect(STEPS).toEqual(["ride", "form", "hold", "absorb", "cross", "emerge", "land", "rest", "fade"]);
    for (let i = 1; i < STEPS.length; i++) expect(JOURNEY[STEPS[i]].at).toBeGreaterThanOrEqual(JOURNEY[STEPS[i - 1]].at);
    for (const step of STEPS) expect(JOURNEY[step].ms).toBeGreaterThan(0);
  });

  it("hands each step to the next: a chip forms as its hot point arrives, is crisp, then is drawn in", () => {
    expect(JOURNEY.ride.at).toBe(0);
    expect(JOURNEY.form.at).toBeLessThan(endOf(JOURNEY.ride));
    expect(JOURNEY.hold.at).toBe(endOf(JOURNEY.form));
    expect(JOURNEY.absorb.at).toBe(endOf(JOURNEY.hold));
    // The light that carries it through the mark starts as the chip goes in, and leaves as the next hot point does.
    expect(JOURNEY.cross.at).toBeGreaterThan(JOURNEY.absorb.at);
    expect(JOURNEY.cross.at).toBeLessThan(endOf(JOURNEY.absorb));
    expect(JOURNEY.emerge.at).toBeLessThan(endOf(JOURNEY.cross));
    expect(JOURNEY.emerge.at).toBeGreaterThan(JOURNEY.cross.at);
    expect(JOURNEY.land.at).toBeLessThan(endOf(JOURNEY.emerge));
    expect(JOURNEY.rest.at).toBe(endOf(JOURNEY.land));
    expect(JOURNEY.fade.at).toBe(endOf(JOURNEY.rest));
  });

  it("ends well inside the loop, so an item is invisible for a while before it leaves again", () => {
    expect(JOURNEY_END_MS).toBe(endOf(JOURNEY.fade));
    expect(JOURNEY_END_MS).toBeLessThan(LOOP_MS);
    expect(LOOP_MS - JOURNEY_END_MS).toBeGreaterThanOrEqual(1500);
  });

  it("has more than one item in flight at every moment, and never more than all of them", () => {
    let fewest = Infinity;
    let most = 0;
    for (let t = 0; t < LOOP_MS; t += 25) {
      let inFlight = 0;
      for (let i = 0; i < ITEM_COUNT; i++) if (itemTimeMs(i, t) < JOURNEY_END_MS) inFlight += 1;
      fewest = Math.min(fewest, inFlight);
      most = Math.max(most, inFlight);
    }
    expect(fewest).toBeGreaterThanOrEqual(2);
    expect(most).toBeLessThanOrEqual(ITEM_COUNT);
  });

  it("shows at most one crisp chip on each side of the mark, so it never gets busy", () => {
    const left = { at: JOURNEY.form.at, ms: endOf(JOURNEY.absorb) - JOURNEY.form.at };
    const right = { at: JOURNEY.land.at, ms: endOf(JOURNEY.fade) - JOURNEY.land.at };
    expect(left.ms).toBeLessThan(STAGGER_MS);
    expect(right.ms).toBeLessThan(STAGGER_MS);
    for (let t = 0; t < LOOP_MS; t += 25) {
      const nearMark = Array.from({ length: ITEM_COUNT }, (_, i) => itemTimeMs(i, t)).filter((x) => within(x, left));
      const nearAgent = Array.from({ length: ITEM_COUNT }, (_, i) => itemTimeMs(i, t)).filter((x) => within(x, right));
      expect(nearMark.length).toBeLessThanOrEqual(1);
      expect(nearAgent.length).toBeLessThanOrEqual(1);
    }
  });

  it("has a gap on each side between one chip leaving and the next forming", () => {
    expect(STAGGER_MS - (endOf(JOURNEY.absorb) - JOURNEY.form.at)).toBeGreaterThanOrEqual(500);
    expect(STAGGER_MS - (endOf(JOURNEY.fade) - JOURNEY.land.at)).toBeGreaterThanOrEqual(150);
  });
});

describe("the still frame", () => {
  it("is a composed moment of the loop: a chip crisp beside the mark, light crossing it, a chip crisp beside the second agent", () => {
    const times = Array.from({ length: ITEM_COUNT }, (_, i) => itemTimeMs(i, POSE_MS));
    // Crisp: fully opaque (a chip is, 60% of the way through forming) until it is drawn in.
    expect(times.some((t) => t >= JOURNEY.form.at + 0.6 * JOURNEY.form.ms && t < JOURNEY.absorb.at)).toBe(true);
    // The core is well inside the mark: past 40% of its crossing and not yet 90%.
    expect(times.some((t) => t > JOURNEY.cross.at + 0.4 * JOURNEY.cross.ms && t < JOURNEY.cross.at + 0.9 * JOURNEY.cross.ms)).toBe(true);
    expect(times.some((t) => within(t, JOURNEY.rest))).toBe(true);
  });

  it("is where every delay puts its animation", () => {
    // An animation of period P whose event starts e into an item's journey is, at the pose, (pose - e) mod P in.
    for (const [period, e] of [
      [LOOP_MS, 0],
      [LOOP_MS, itemStartMs(2)],
      [STAGGER_MS, JOURNEY.cross.at],
      [STAGGER_MS, SHARED.nodeB.at],
    ] as const) {
      const delay = delayMs(e, period);
      expect(delay).toBeLessThanOrEqual(0);
      expect(delay).toBeGreaterThan(-period);
      expect((((-delay - (POSE_MS - e)) % period) + period) % period).toBe(0);
    }
    expect(itemDelayMs(0)).toBe(-POSE_MS);
    expect(itemDelayMs(1)).toBe(-(POSE_MS - STAGGER_MS + LOOP_MS));
  });

  it("is never a positive delay, so nothing waits to start", () => {
    for (let i = 0; i < ITEM_COUNT; i++) expect(itemDelayMs(i)).toBeLessThanOrEqual(0);
    for (const event of Object.keys(SHARED) as (keyof typeof SHARED)[]) expect(sharedDelayMs(event)).toBeLessThanOrEqual(0);
    for (const pace of ["swift", "drift"] as const) for (const { step } of AMBIENT) expect(ambientDelayMs(pace, step)).toBeLessThanOrEqual(0);
  });
});

describe("the grid", () => {
  const residues = () => {
    const delays = [
      ...Array.from({ length: ITEM_COUNT }, (_, i) => itemDelayMs(i)),
      ...(Object.keys(SHARED) as (keyof typeof SHARED)[]).map((event) => sharedDelayMs(event)),
      ...AMBIENT.map((spec) => ambientDelayMs(spec.pace, spec.step)),
    ];
    return new Set(delays.map((d) => ((d % STAGGER_MS) + STAGGER_MS) % STAGGER_MS));
  };

  it("turns every animation over at one of two instants in each stagger: each iteration costs the browser a style recalculation", () => {
    expect(residues().size).toBeLessThanOrEqual(2);
  });

  it("keeps every period a whole number of staggers", () => {
    for (const { periodMs } of Object.values(AMBIENT_PACE)) expect(periodMs % STAGGER_MS).toBe(0);
    expect(LOOP_MS % STAGGER_MS).toBe(0);
  });
});

describe("shared events", () => {
  it("begin with the steps they belong to", () => {
    expect(SHARED.core).toEqual({ at: JOURNEY.cross.at, ms: JOURNEY.cross.ms });
    expect(SHARED.entry.at).toBe(JOURNEY.absorb.at);
    expect(SHARED.exit.at).toBe(JOURNEY.emerge.at);
    expect(SHARED.nodeA.at).toBe(JOURNEY.ride.at);
    expect(SHARED.pulse.at).toBe(JOURNEY.absorb.at);
    expect(SHARED.nodeB.at).toBe(JOURNEY.fade.at);
  });

  it("each fit one stagger, or the next item's would begin before it ended", () => {
    for (const [name, win] of Object.entries(SHARED)) expect(win.ms, name).toBeLessThanOrEqual(STAGGER_MS);
    // Both agents answer with the same keyframes.
    expect(SHARED.nodeA.ms).toBe(SHARED.nodeB.ms);
  });

  it("put a shared event where it belongs: its delay is its place in the loop at the pose", () => {
    expect(sharedDelayMs("core")).toBe(delayMs(JOURNEY.cross.at, STAGGER_MS));
    expect(sharedDelayMs("nodeB")).toBe(delayMs(SHARED.nodeB.at, STAGGER_MS));
  });

  it("repeat every stagger, once per item, so one element serves all four", () => {
    const keyframesByName = conduitKeyframes();
    for (const name of ["cd-core", "cd-entry", "cd-exit", "cd-pulse", "cd-swell", "cd-node-flash", "cd-node-ring"]) {
      const sheet = keyframesByName[name];
      expect(sheet, name).toBeTruthy();
      // The last event ends inside one period: its last stop is at or before the period's end (100%).
      const percents = [...sheet.matchAll(/^\s+([\d.]+)%/gm)].map((m) => Number(m[1]));
      expect(Math.max(...percents)).toBe(100);
    }
    // The longest event is the core's crossing; it has to fit one stagger.
    expect(JOURNEY.cross.ms).toBeLessThan(STAGGER_MS);
  });
});

describe("ambient light", () => {
  it("runs on periods that divide the loop, so it repeats without a seam", () => {
    for (const { periodMs, runMs } of Object.values(AMBIENT_PACE)) {
      expect(LOOP_MS % periodMs).toBe(0);
      expect(runMs).toBeLessThan(periodMs);
    }
  });

  it("has two run windows in each pace, both inside its period", () => {
    for (const { periodMs, runMs, slots } of Object.values(AMBIENT_PACE)) {
      expect(slots).toHaveLength(2);
      for (const start of slots) expect(start + runMs).toBeLessThanOrEqual(periodMs);
    }
  });

  it("puts each comet a whole number of staggers along its period, so it turns over with everything else", () => {
    for (const spec of AMBIENT) {
      const { periodMs } = AMBIENT_PACE[spec.pace];
      const delay = ambientDelayMs(spec.pace, spec.step);
      expect(delay).toBeGreaterThan(-periodMs);
      expect(spec.slot).toBeLessThan(AMBIENT_PACE[spec.pace].slots.length);
      expect(((delay % STAGGER_MS) + STAGGER_MS) % STAGGER_MS).toBe((((-POSE_MS) % STAGGER_MS) + STAGGER_MS) % STAGGER_MS);
    }
  });

  it("names its keyframes by stream, pace and slot", () => {
    expect(ambientName("a", "swift", 1)).toBe("cd-amb-a-swift-1");
    expect(ITEM_RUN).toEqual({ a: "cd-run-in", b: "cd-run-out" });
  });

  it("mixes swift and drifting comets", () => {
    expect(new Set(AMBIENT.map((s) => s.pace))).toEqual(new Set(["swift", "drift"]));
  });

  it("stops short of stream B's tight end", () => {
    expect(STREAM_B_AMBIENT_END).toBeLessThan(1);
    expect(STREAM_B_AMBIENT_END).toBeGreaterThan(0.6);
  });
});

describe("easing", () => {
  it("is CSS's cubic-bezier: it starts at 0, ends at 1 and a straight line is the identity", () => {
    const line = bezier([0.25, 0.25, 0.75, 0.75]);
    for (const p of [0, 0.1, 0.5, 0.9, 1]) expect(line(p)).toBeCloseTo(p, 4);
    const ease = bezier(EASE.inOut);
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeCloseTo(0.5, 4);
  });

  it("only goes forward", () => {
    for (const curve of Object.values(EASE)) {
      const f = bezier(curve);
      let previous = -1;
      for (let i = 0; i <= 50; i++) {
        const v = f(i / 50);
        expect(v).toBeGreaterThanOrEqual(previous - 1e-9);
        previous = v;
      }
    }
  });

  it("starts a ride slowly and a thrown light fast", () => {
    expect(bezier(EASE.ride)(0.15)).toBeLessThan(0.15);
    expect(bezier(EASE.emerge)(0.15)).toBeGreaterThan(0.15);
  });

  it("writes itself as CSS", () => {
    expect(css([0.4, 0, 0.12, 1])).toBe("cubic-bezier(0.4, 0, 0.12, 1)");
  });
});

describe("keyframes()", () => {
  it("writes stops as percentages of the period and holds the first and last state to the period's ends", () => {
    const sheet = keyframes("t", 1000, [
      { at: 250, style: { opacity: 0 }, ease: "ease-out" },
      { at: 500, style: { opacity: 1 } },
    ]);
    expect(sheet).toBe(
      [
        "@keyframes t {",
        "  0% { opacity: 0; }",
        "  25% { opacity: 0; animation-timing-function: ease-out; }",
        "  50% { opacity: 1; }",
        "  100% { opacity: 1; }",
        "}",
      ].join("\n"),
    );
  });

  it("refuses stops out of order or past the period", () => {
    expect(() => keyframes("t", 1000, [{ at: 600, style: {} }, { at: 300, style: {} }])).toThrow(/out of order/);
    expect(() => keyframes("t", 1000, [{ at: 1200, style: {} }])).toThrow(/past 1000ms/);
    expect(() => keyframes("t", 1000, [])).toThrow(/no stops/);
  });
});

describe("a comet's keyframes", () => {
  const [run, tail] = runKeyframes({
    name: "t-run",
    periodMs: 6000,
    startMs: 1000,
    runMs: 2000,
    skew: 0.36,
    tEnd: 1,
    ease: EASE.glide,
    endScale: 1,
  });
  const stops = (sheet: string) => [...sheet.matchAll(/^\s+([\d.]+)% \{ ([^}]*) \}/gm)].map((m) => ({ at: Number(m[1]), body: m[2] }));

  it("leaves at its start, arrives at its end and is dark before and after", () => {
    const s = stops(run);
    expect(s[0].at).toBe(0);
    expect(s[0].body).toContain("opacity: 0;");
    expect(s.at(-1)!.at).toBe(100);
    expect(s.at(-1)!.body).toContain("opacity: 0;");
    const lit = s.filter((x) => /opacity: 1;/.test(x.body));
    expect(lit.length).toBeGreaterThan(0);
    expect(Math.min(...lit.map((x) => x.at))).toBeGreaterThan((1000 / 6000) * 100);
    expect(Math.max(...lit.map((x) => x.at))).toBeLessThan((3000 / 6000) * 100);
  });

  it("moves by translate and turns by rotate (atan2 of its lane's direction), so it follows its lane", () => {
    for (const { body } of stops(run)) {
      expect(body).toMatch(/translate: calc\(var\(--lk\) \* calc\(-?[\d.]+ \* 1px\)\) calc\(var\(--hk\) \* calc\(-?[\d.]+ \* 1px\)\);/);
      expect(body).toMatch(/rotate: atan2\(calc\(var\(--hk\) \* calc\(-?[\d.]+ \* 1px\)\), calc\(var\(--lk\) \* calc\(-?[\d.]+ \* 1px\)\)\);/);
    }
  });

  it("grows its tail out of the head and folds it back, on the same stops", () => {
    const t = stops(tail);
    expect(t.length).toBe(stops(run).length);
    expect(t.some((x) => /scale: 0.04 1;/.test(x.body))).toBe(true);
    expect(t.some((x) => /scale: 1 1;/.test(x.body))).toBe(true);
    expect(tail).toContain("@keyframes t-run-tail");
  });

  it("has a tail that is never longer than itself and never gone", () => {
    for (let at = 0; at <= 1.0001; at += 0.05) {
      expect(tailScale(Math.min(at, 1))).toBeGreaterThan(0);
      expect(tailScale(Math.min(at, 1))).toBeLessThanOrEqual(1);
    }
    expect(tailScale(0)).toBeLessThan(0.1);
    expect(tailScale(0.5)).toBe(1);
    expect(tailScale(1)).toBeLessThan(0.2);
  });
});

describe("the page's keyframes", () => {
  const all = conduitKeyframes();
  const names = Object.keys(all);

  it("are every one the stage animates, and each with a matching tail where there is a run", () => {
    expect(names).toEqual(
      expect.arrayContaining([
        "cd-run-in",
        "cd-run-in-tail",
        "cd-run-out",
        "cd-run-out-tail",
        ...(["a", "b"] as const).flatMap((side) =>
          (["swift", "drift"] as const).flatMap((pace) => [0, 1].flatMap((slot) => [ambientName(side, pace, slot as 0 | 1), `${ambientName(side, pace, slot as 0 | 1)}-tail`])),
        ),
        "cd-chip-in",
        "cd-chip-out",
        "cd-glow-in",
        "cd-glow-out",
        "cd-core",
        "cd-entry",
        "cd-exit",
        "cd-pulse",
        "cd-swell",
        "cd-node-flash",
        "cd-node-ring",
        "cd-breathe",
      ]),
    );
    expect(conduitCss()).toBe(Object.values(all).join("\n"));
  });

  it("only move opacity, translate, rotate and scale", () => {
    const props = new Set<string>();
    for (const sheet of Object.values(all)) for (const m of sheet.matchAll(/([a-z-]+): [^;]+;/g)) props.add(m[1]);
    props.delete("animation-timing-function");
    expect([...props].sort()).toEqual(["opacity", "rotate", "scale", "translate"]);
  });

  it("have stops in order from 0% to 100%", () => {
    for (const [name, sheet] of Object.entries(all)) {
      const percents = [...sheet.matchAll(/^\s+([\d.]+)%/gm)].map((m) => Number(m[1]));
      expect(percents[0], name).toBe(0);
      expect(percents.at(-1), name).toBe(100);
      for (let i = 1; i < percents.length; i++) expect(percents[i], name).toBeGreaterThanOrEqual(percents[i - 1]);
    }
  });

  it("start and end dark, so the loop has no seam where it repeats", () => {
    for (const name of ["cd-run-in", "cd-run-out", "cd-chip-in", "cd-chip-out", "cd-glow-in", "cd-glow-out", "cd-core", "cd-entry", "cd-exit", "cd-pulse", "cd-node-flash", "cd-node-ring"]) {
      const sheet = all[name];
      const first = /^\s+0% \{ ([^}]*) \}/m.exec(sheet)![1];
      const last = /^\s+100% \{ ([^}]*) \}/m.exec(sheet)![1];
      const opacity = (body: string) => Number(/opacity: ([\d.]+);/.exec(body)![1]);
      // The ring is lit when it begins (it leaves the agent at once) and gone when it ends; the others start and end at 0.
      if (name === "cd-node-ring") expect(opacity(last)).toBe(0);
      else {
        expect(opacity(first), name).toBe(0);
        expect(opacity(last), name).toBe(0);
      }
    }
    // The breathing and the swell are not dark; what matters is that they begin where they end.
    const state = (sheet: string, at: string) => /\{ ([^}]*) \}/.exec(sheet.split("\n").find((line) => line.trim().startsWith(`${at}% {`))!)![1].replace(/ animation-timing-function: [^;]+;/, "");
    for (const name of ["cd-breathe", "cd-swell"]) expect(state(all[name], "0")).toBe(state(all[name], "100"));
  });

  it("put a chip's crystallising where its step table says, in the loop's own percentages", () => {
    const percent = (ms: number) => Number(((ms / LOOP_MS) * 100).toFixed(3));
    const chip = all["cd-chip-in"];
    for (const ms of [JOURNEY.form.at, JOURNEY.form.at + JOURNEY.form.ms, JOURNEY.absorb.at, endOf(JOURNEY.absorb)]) {
      expect(chip).toContain(`${percent(ms)}% {`);
    }
    const out = all["cd-chip-out"];
    for (const ms of [JOURNEY.land.at, endOf(JOURNEY.land), JOURNEY.fade.at, endOf(JOURNEY.fade)]) expect(out).toContain(`${percent(ms)}% {`);
  });
});
