// The GL side of the hero's picture: three programs, four small framebuffer targets, one oversized triangle. No DOM beyond the canvas it is
// handed, so a test page can drive it too. Raw WebGL1, no dependencies.
//
//   glow, blur  (192 by 96, RGBA8)  the mark's own light, small, and blurred twice, for the room it lights
//   compose     (canvas)            the waves, the room and the mark, darker behind the copy, with film grain
//
// The current they follow is worked out once, when this is made, and kept as textures (heroFlow.ts).

import {
  BLUR_UNIFORMS,
  buildBlurFragmentShader,
  buildCompositeFragmentShader,
  buildGlowFragmentShader,
  COMPOSITE_UNIFORMS,
  GLOW_UNIFORMS,
  LONG_EXPOSURE_TUNING,
  LX_VERTEX_SHADER,
  type LongExposureTuning,
} from "./longExposureShader";
import {
  biasFeatherPx,
  biasSlots,
  canvasSize,
  grainSeed,
  type Rect,
  UNUSED_SLOT,
} from "./longExposureLayout";
import { CHANNEL, channelFlow, CODE, markDistances, RIVER, riverFlow } from "./heroFlow";
import { markFrame, type MarkPlace, packPairs, ROOM, viewAt } from "./heroMark";

/** Before it is measured: far off the card, so the waves run undisturbed. */
const NO_MARK: MarkPlace = { x: -1e4, y: -1e4, scale: 1 };

const NO_LABELS = { y0: UNUSED_SLOT, y1: UNUSED_SLOT };

export interface HeroFrame {
  /** Seconds the waves have been running. It never skips. */
  clock: number;
  /** Seconds into the story (heroMark.ts): the same, until a visitor sends the light on. */
  story: number;
  /** Seconds since the page began to bring up the copy, which goes on its own: the picture is dark behind it from the moment it shows. */
  copy: number;
  /** Re-seeds the film grain: a new number thirty times a second, and 0 for fixed grain, as in the still and under reduced motion. */
  grain: number;
}

export interface LongExposureRenderer {
  /** Size the canvas for a card of this CSS size. Cheap when nothing changed. */
  resize(cssWidth: number, cssHeight: number, devicePixelRatio: number): void;
  /**
   * Tell the shader where the copy sits (CSS px inside the card) so the picture behind it goes
   * dark. Takes effect on the next render. An empty list falls back to where the copy usually is.
   */
  setCopyRects(rects: readonly Rect[]): void;
  /** Where the row of labels under the mark sits: the picture there is dimmed too, but less. Takes effect on the next render. */
  setLabels(row: Rect | null): void;
  /** Where the mark sits, or null for no mark. Takes effect on the next render. */
  setMark(place: MarkPlace | null): void;
  render(frame: HeroFrame): void;
  /** Free every GL object. The context itself is the caller's to lose. */
  dispose(): void;
}

interface Program<U extends string> {
  program: WebGLProgram;
  uniforms: Record<U, WebGLUniformLocation | null>;
}

interface Target {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  width: number;
  height: number;
}

function warn(...args: unknown[]) {
  if (process.env.NODE_ENV !== "production") console.warn("[LongExposureField]", ...args);
}

/**
 * Hands a program to the driver and asks nothing about it yet: asking would wait for it, and three can be compiled at once, while the
 * current is worked out.
 */
function submit(gl: WebGLRenderingContext, vertexSource: string, fragmentSource: string) {
  const program = gl.createProgram();
  const shaders = ([[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]] as const).map(([type, source]) => {
    const shader = gl.createShader(type);
    if (!shader || !program) return shader;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    return shader;
  });
  if (program) {
    gl.bindAttribLocation(program, 0, "aPos");
    gl.linkProgram(program);
  }
  return { program, shaders };
}

/** Waits for a submitted program, or says why it will not do. */
function finish<U extends string>(
  gl: WebGLRenderingContext,
  { program, shaders }: ReturnType<typeof submit>,
  names: readonly U[],
): Program<U> | null {
  const linked = !!program && !!gl.getProgramParameter(program, gl.LINK_STATUS);
  if (!linked) warn("a shader would not build:", program && gl.getProgramInfoLog(program), ...shaders.map((s) => s && gl.getShaderInfoLog(s)));
  for (const shader of shaders) if (shader) gl.deleteShader(shader); // flagged for deletion once linked
  if (!program || !linked) {
    if (program) gl.deleteProgram(program);
    return null;
  }
  const uniforms = {} as Record<U, WebGLUniformLocation | null>;
  for (const name of names) uniforms[name] = gl.getUniformLocation(program, name);
  return { program, uniforms };
}

function createTarget(gl: WebGLRenderingContext, width: number, height: number, filter: number): Target | null {
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  if (!texture || !framebuffer) {
    if (texture) gl.deleteTexture(texture);
    if (framebuffer) gl.deleteFramebuffer(framebuffer);
    return null;
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (!complete) {
    gl.deleteTexture(texture);
    gl.deleteFramebuffer(framebuffer);
    return null;
  }
  return { texture, framebuffer, width, height };
}

/** Bytes as a texture. `wrap` needs power-of-two sides. */
function createTexture(gl: WebGLRenderingContext, data: Uint8Array, width: number, height: number, wrap: number): WebGLTexture | null {
  const texture = gl.createTexture();
  if (!texture) return null;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  return texture;
}

/** The mark's light is drawn at this size, px, and blurred by these many mark units. */
const GLOW = { width: 192, height: 96, soft: 7, wide: 34 } as const;

const NOISE_SIDE = 256;
/** The same random bytes on every visit, so the picture at a given second is always the same picture. */
function noiseBytes(): Uint8Array {
  const data = new Uint8Array(NOISE_SIDE * NOISE_SIDE * 4);
  let seed = 0x9e3779b9;
  for (let i = 0; i < data.length; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    data[i] = (seed >>> 16) & 255;
  }
  return data;
}

/** The two currents (heroFlow.ts), and the noise the floor ripples with. */
function createCurrents(gl: WebGLRenderingContext) {
  const distances = markDistances();
  const channel = channelFlow(distances);
  const river = riverFlow(distances, channel);
  return {
    channel: createTexture(gl, packPairs(channel.thread, channel.time, CODE.thread, CODE.time), CHANNEL.width, CHANNEL.height, gl.CLAMP_TO_EDGE),
    river: createTexture(gl, packPairs(river.thread, river.time, CODE.shift, CODE.lag), RIVER.width, RIVER.height, gl.CLAMP_TO_EDGE),
    noise: createTexture(gl, noiseBytes(), NOISE_SIDE, NOISE_SIDE, gl.REPEAT),
  };
}

function deleteTarget(gl: WebGLRenderingContext, target: Target | null) {
  if (!target) return;
  gl.deleteFramebuffer(target.framebuffer);
  gl.deleteTexture(target.texture);
}

/**
 * Builds the pipeline on `gl`, or returns null when it cannot: no highp floats
 * in fragment shaders, a shader that will not compile, or no usable
 * framebuffers. The caller then keeps the static image.
 */
export function createLongExposureRenderer(
  gl: WebGLRenderingContext,
  canvas: HTMLCanvasElement,
  tuning: LongExposureTuning = LONG_EXPOSURE_TUNING,
): LongExposureRenderer | null {
  // The hash and the noise need real highp floats. Practically every GPU has them.
  const high = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
  if (!high || high.precision === 0) return null;

  const [first, second, third] = [buildCompositeFragmentShader(tuning), buildGlowFragmentShader(), buildBlurFragmentShader()].map((source) =>
    submit(gl, LX_VERTEX_SHADER, source),
  );
  const buffer = gl.createBuffer();
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const currents = createCurrents(gl);
  const compose = finish(gl, first, COMPOSITE_UNIFORMS);
  const glow = finish(gl, second, GLOW_UNIFORMS);
  const blur = finish(gl, third, BLUR_UNIFORMS);
  // The light as it is, blurred a little, blurred a lot, and one to blur by way of.
  const [sharp, soft, wide, spare] = [0, 1, 2, 3].map(() => createTarget(gl, GLOW.width, GLOW.height, gl.LINEAR));

  const programs = [compose, glow, blur];
  const releaseAll = () => {
    for (const p of programs) if (p) gl.deleteProgram(p.program);
    if (buffer) gl.deleteBuffer(buffer);
    for (const texture of Object.values(currents)) if (texture) gl.deleteTexture(texture);
    for (const target of [sharp, soft, wide, spare]) deleteTarget(gl, target);
  };
  const { channel, river, noise } = currents;
  if (!compose || !glow || !blur || !buffer || !channel || !river || !noise || !sharp || !soft || !wide || !spare) {
    releaseAll();
    return null;
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  // One oversized triangle covers the viewport.
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);

  let cssW = 0;
  let cssH = 0;
  let ready = false;
  let rects: readonly Rect[] = [];
  let labels: Pick<Rect, "y0" | "y1"> = NO_LABELS;
  let mark: MarkPlace = NO_MARK;

  function bindTexture(unit: number, texture: WebGLTexture) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
  }

  function drawInto(target: Target) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, target.width, target.height);
  }

  /** The light of the mark at this moment, and the two blurs of it. */
  function drawGlow(frame: ReturnType<typeof markFrame>, story: number) {
    if (!glow || !blur || !channel || !sharp || !soft || !wide || !spare) return;
    gl.useProgram(glow.program);
    drawInto(sharp);
    bindTexture(0, channel);
    gl.uniform1i(glow.uniforms.uChannel, 0);
    gl.uniform3f(glow.uniforms.uTime, story, 0, 0);
    gl.uniform2f(glow.uniforms.uExposure, frame.shutter, 0);
    gl.uniform4f(glow.uniforms.uHere, frame.tail, frame.head, frame.glow, frame.yours);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.useProgram(blur.program);
    gl.uniform1i(blur.uniforms.uSource, 0);
    for (const [from, to, reach] of [[sharp, soft, GLOW.soft], [soft, wide, GLOW.wide]] as const) {
      drawInto(spare);
      bindTexture(0, from.texture);
      gl.uniform2f(blur.uniforms.uReach, reach / ROOM.light.width, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      drawInto(to);
      bindTexture(0, spare.texture);
      gl.uniform2f(blur.uniforms.uReach, 0, reach / ROOM.light.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  return {
    resize(w, h, ratio) {
      const size = canvasSize(w, h, ratio, tuning.maxDpr, tuning.pixelBudget);
      if (canvas.width !== size.width || canvas.height !== size.height) {
        canvas.width = size.width; // clears the canvas, so the caller draws right after
        canvas.height = size.height;
      }
      cssW = Math.max(1, w);
      cssH = Math.max(1, h);
      ready = true;
    },

    setCopyRects(next) {
      rects = next;
    },

    setLabels(row) {
      labels = row ?? NO_LABELS;
    },

    setMark(place) {
      mark = place ?? NO_MARK;
    },

    render({ clock, story, copy, grain }) {
      if (!ready || gl.isContextLost()) return;
      const frame = markFrame(story);
      drawGlow(frame, story);

      const u = compose.uniforms;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(compose.program);
      [channel, river, noise, sharp.texture, soft.texture, wide.texture].forEach((texture, i) => bindTexture(i, texture));
      gl.uniform1i(u.uChannel, 0);
      gl.uniform1i(u.uRiver, 1);
      gl.uniform1i(u.uNoise, 2);
      gl.uniform1i(u.uSharp, 3);
      gl.uniform1i(u.uSoft, 4);
      gl.uniform1i(u.uWide, 5);
      gl.uniform2f(u.uRes, canvas.width, canvas.height);
      const seed = grainSeed(grain);
      gl.uniform2f(u.uGrainSeed, seed.x, seed.y);
      const scale = canvas.width / cssW;
      gl.uniform4fv(u.uRects, biasSlots(rects, cssW, cssH, scale, tuning.bias));
      gl.uniform2f(u.uLabels, labels.y0 * scale, labels.y1 * scale);
      gl.uniform1f(u.uFeather, biasFeatherPx(cssW, cssH, scale, tuning.bias));
      gl.uniform1f(u.uPx, scale);
      const view = viewAt(story, mark, cssW, cssH);
      gl.uniform3f(u.uView, view.x * scale, view.y * scale, view.zoom);
      gl.uniform3f(u.uTime, story, clock, copy);
      gl.uniform3f(u.uMark, mark.x * scale, mark.y * scale, mark.scale * scale);
      gl.uniform2f(u.uExposure, frame.shutter, frame.river);
      gl.uniform4f(u.uHere, frame.tail, frame.head, frame.glow, frame.yours);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },

    dispose() {
      ready = false;
      if (gl.isContextLost()) return;
      releaseAll();
    },
  };
}
