import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { cellAt, CELLS, MARGIN, PARTS, type Scene } from "./loopStory";
import {
  GRID,
  LINE_FRAGMENT_SHADER,
  LINE_UNIFORMS,
  LINE_VERTEX_SHADER,
  RIBBON,
  SCREEN_FRAGMENT_SHADER,
  SCREEN_UNIFORMS,
  SCREEN_VERTEX_SHADER,
  SIZE_RANGE,
} from "./loopLightShader";
import { compile, link } from "./marketingGl";

/** One scan line, in the mark's units: six to a cell. */
const PITCH = 1.7;
/** Points along the outline. */
const POINTS = 2000;

/** A scan line in whole pixels, so that all are the same, and never so few that a line has no shape. */
export const pitchPx = (scale: number) => Math.max(4, Math.round(PITCH * scale));

/** Where each of CELLS is in the texture. */
export const TEXELS: readonly number[] = PARTS.flatMap(({ cells: [across, down], block }, part) => {
  const left = PARTS.slice(0, part).reduce((sum, { cells }) => sum + cells[0], 0);
  const top = block === null ? GRID.bridgeRow : 0;
  return Array.from({ length: across * down }, (_, i) => (top + Math.floor(i / across)) * GRID.across + left + (i % across));
});

type Point = { x: number; y: number };

/**
 * Two corners for each point along the outline, one on each side: x, y, how far to that side, how far along, and the way out. Where the outline
 * turns, the side it turns to is only as wide as the turn, so the ribbon never folds over itself.
 */
export function ribbon(points: readonly Point[]): Float32Array {
  const last = points.length - 1;
  const step = (i: number) => {
    const [a, b] = [points[Math.max(0, Math.min(last - 1, i))], points[Math.max(1, Math.min(last, i + 1))]];
    return { x: b.x - a.x, y: b.y - a.y, run: Math.hypot(b.x - a.x, b.y - a.y) || 1 };
  };
  // The radius of the turn at each point, with the side it turns to as its sign.
  const turns = points.map((_, i) => {
    const [a, b] = [step(i - 1), step(i)];
    const bend = Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
    return Math.abs(bend) < 1e-4 ? Infinity : (a.run + b.run) / 2 / bend;
  });
  const out = new Float32Array(points.length * 12);
  points.forEach(({ x, y }, i) => {
    const [a, b] = [step(i - 1), step(i)];
    const run = Math.hypot(a.x + b.x, a.y + b.y) || 1;
    const [nx, ny] = [(a.y + b.y) / run, -(a.x + b.x) / run];
    let [one, other] = [RIBBON, RIBBON];
    for (const radius of turns.slice(Math.max(0, i - 2), i + 3)) {
      if (radius < 0) one = Math.min(one, -radius * 0.9);
      else other = Math.min(other, radius * 0.9);
    }
    out.set([x, y, one, i / last, nx, ny, x, y, -other, i / last, nx, ny], i * 12);
  });
  return out;
}

/**
 * The line, its light, and the old screen inside the mark (loopLightShader.ts). Returns null if the browser has no WebGL, and the drawing in the page
 * then does without the screen.
 */
export function light(canvas: HTMLCanvasElement, line: SVGPathElement) {
  const gl = canvas.getContext("webgl", { alpha: true, antialias: false, depth: false, stencil: false, powerPreference: "low-power" });
  if (!gl || !gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision) return null;
  const length = line.getTotalLength();
  const outline = ribbon(Array.from({ length: POINTS }, (_, i) => line.getPointAtLength((i / (POINTS - 1)) * length)));
  const build = () => {
    const [flat, along] = [compile(gl, gl.VERTEX_SHADER, SCREEN_VERTEX_SHADER), compile(gl, gl.VERTEX_SHADER, LINE_VERTEX_SHADER)];
    const screen = flat && link(gl, flat, SCREEN_FRAGMENT_SHADER, SCREEN_UNIFORMS);
    const stroke = along && link(gl, along, LINE_FRAGMENT_SHADER, LINE_UNIFORMS, ["aAt", "aOut"]);
    if (flat) gl.deleteShader(flat);
    if (along) gl.deleteShader(along);
    if (!screen || !stroke) return null;
    const buffer = (data: Float32Array) => {
      const made = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, made);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      return made;
    };
    const texture = (unit: number) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
      for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
    };
    texture(0); // the cells
    texture(1); // the mark's shape
    gl.enableVertexAttribArray(0);
    gl.blendFunc(gl.ONE, gl.ONE);
    return { screen, stroke, triangle: buffer(new Float32Array([-1, -1, 3, -1, -1, 3])), outline: buffer(outline) };
  };
  let made = build();
  if (!made) return null;
  const cells = new Uint8Array(GRID.across * GRID.down * 4);
  let scale = 1; // pixels to one of the mark's units
  let ratio = 1;
  let turn = 0;

  const fit = (lean = false) => {
    ratio = Math.min(window.devicePixelRatio || 1, lean ? 1 : 2);
    const box = canvas.getBoundingClientRect();
    const [width, height] = [Math.max(1, Math.round(box.width * ratio)), Math.max(1, Math.round(box.height * ratio))];
    canvas.width = width;
    canvas.height = height;
    scale = width / (446 + 2 * MARGIN);
    if (!made) return;
    // The mark in red, and in green its shadow, which is the mark out of focus.
    const drawing = document.createElement("canvas");
    [drawing.width, drawing.height] = [width, height];
    const pen = drawing.getContext("2d");
    if (!pen) return;
    pen.fillStyle = "#000";
    pen.fillRect(0, 0, width, height);
    pen.globalCompositeOperation = "lighter";
    const mark = new Path2D(HYPHER_MARK_PATH);
    pen.setTransform(scale, 0, 0, scale, MARGIN * scale, MARGIN * scale);
    pen.fillStyle = "#f00";
    pen.fill(mark);
    pen.setTransform(scale, 0, 0, scale, MARGIN * scale - 2 * width, MARGIN * scale);
    pen.shadowColor = "#0f0";
    pen.shadowBlur = 14 * scale;
    pen.shadowOffsetX = 2 * width;
    pen.fill(mark);
    gl.activeTexture(gl.TEXTURE1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, drawing);
  };

  return {
    fit,
    /** After the browser took the context away and gave it back. */
    restore(lean: boolean) {
      made = build();
      fit(lean);
      return made !== null;
    },
    /** Lets the context go at once. The canvas cannot be used again. */
    dispose() {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
    clear() {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    },
    draw(scene: Scene, x: number, y: number) {
      if (!made || gl.isContextLost()) return;
      CELLS.forEach((cell, i) => {
        const { bright, size } = cellAt(cell, scene, x, y);
        cells[TEXELS[i] * 4] = 255 * bright;
        cells[TEXELS[i] * 4 + 1] = (255 * size) / SIZE_RANGE;
      });
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, GRID.across, GRID.down, 0, gl.RGBA, gl.UNSIGNED_BYTE, cells);

      const { screen, stroke } = made;
      gl.disable(gl.BLEND);
      gl.useProgram(screen.program);
      gl.bindBuffer(gl.ARRAY_BUFFER, made.triangle);
      gl.disableVertexAttribArray(1);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.uniform1i(screen.uniforms.uCells, 0);
      gl.uniform1i(screen.uniforms.uShape, 1);
      gl.uniform2f(screen.uniforms.uRes, canvas.width, canvas.height);
      gl.uniform1f(screen.uniforms.uScale, scale);
      gl.uniform1f(screen.uniforms.uPitch, pitchPx(scale));
      gl.uniform2f(screen.uniforms.uTip, x, y);
      gl.uniform1f(screen.uniforms.uTipLight, scene.tip);
      gl.uniform1f(screen.uniforms.uOn, scene.begun * (1 - scene.gone));
      gl.uniform1f(screen.uniforms.uGone, scene.gone);
      gl.uniform1f(screen.uniforms.uBeat, scene.beat);
      turn = (turn + 1) % 512;
      gl.uniform1f(screen.uniforms.uSeed, turn);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (scene.line <= 0 && scene.tip <= 0) return;
      gl.enable(gl.BLEND);
      gl.useProgram(stroke.program);
      gl.bindBuffer(gl.ARRAY_BUFFER, made.outline);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16);
      gl.uniform2f(stroke.uniforms.uRes, canvas.width, canvas.height);
      gl.uniform1f(stroke.uniforms.uScale, scale);
      gl.uniform1f(stroke.uniforms.uWidth, 0.7 * ratio);
      gl.uniform2f(stroke.uniforms.uTip, x, y);
      gl.uniform1f(stroke.uniforms.uTipLight, scene.tip);
      gl.uniform1f(stroke.uniforms.uLine, scene.line * (1 - scene.open)); // no glints round a mark that is already white
      gl.uniform1f(stroke.uniforms.uDrawn, scene.drawn);
      gl.uniform1f(stroke.uniforms.uBeat, scene.beat);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, POINTS * 2);
    },
  };
}
