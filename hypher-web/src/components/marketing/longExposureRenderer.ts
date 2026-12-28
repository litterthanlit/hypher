// The GL side of the long-exposure hero: four programs, three framebuffer
// targets, one oversized triangle. No DOM beyond the canvas it is handed, so a
// test page can drive it too. Raw WebGL1, no dependencies.
//
//   A  field    (half working res, RGBA8)   tone + flow direction, upsampled bilinearly
//   B  smear    (working res, RGBA8)        line integral convolution along the flow, with hairline grain beside it
//   B2 silk     (working res, RGBA8)        a short second smear that joins the grain into strands
//   C  compose  (canvas res, canvas)   upscale, dark water behind the copy, film grain
//
// Everything is RGBA8, for the widest support. The convolution averages in float
// inside the shader and the composite adds a hair of static dither, so the 8-bit
// targets show no banding (checked against half-float targets: no visible difference).

import {
  buildCompositeFragmentShader,
  buildFieldFragmentShader,
  buildSilkFragmentShader,
  buildSmearFragmentShader,
  COMPOSITE_UNIFORMS,
  FIELD_UNIFORMS,
  LONG_EXPOSURE_TUNING,
  LX_VERTEX_SHADER,
  SILK_UNIFORMS,
  SMEAR_UNIFORMS,
  type LongExposureTuning,
} from "./longExposureShader";
import {
  biasFeatherPx,
  biasSlots,
  canvasSize,
  cellPx,
  coverWindow,
  fieldSize,
  grainSeed,
  loopPhase,
  maxStreakPx,
  meltAt,
  workingSize,
  type Rect,
} from "./longExposureLayout";

export interface LongExposureRenderer {
  /** Size the canvas and the working targets for a card of this CSS size, `lean` on a slow device. Cheap when nothing changed. */
  resize(cssWidth: number, cssHeight: number, devicePixelRatio: number, lean?: boolean): void;
  /**
   * Tell the shader where the copy sits (CSS px inside the card) so the water behind it goes
   * dark. Takes effect on the next render. An empty list falls back to where the copy usually is.
   */
  setCopyRects(rects: readonly Rect[]): void;
  /**
   * Draw one frame. `clockSeconds` is the animation clock; the loop phase follows from it. `grainFrame`
   * re-seeds the film grain: pass a new number for each drawn frame, and 0 (the default) for fixed
   * grain, as in the still and under reduced motion.
   */
  render(clockSeconds: number, grainFrame?: number): void;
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

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    warn("shader compile failed:", gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function link<U extends string>(
  gl: WebGLRenderingContext,
  vertex: WebGLShader,
  fragmentSource: string,
  names: readonly U[],
): Program<U> | null {
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!fs || !program) {
    if (fs) gl.deleteShader(fs);
    if (program) gl.deleteProgram(program);
    return null;
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fs);
  gl.bindAttribLocation(program, 0, "aPos");
  gl.linkProgram(program);
  gl.deleteShader(fs); // flagged for deletion once linked
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    warn("program link failed:", gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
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

  const vertex = compile(gl, gl.VERTEX_SHADER, LX_VERTEX_SHADER);
  if (!vertex) return null;
  const field = link(gl, vertex, buildFieldFragmentShader(tuning), FIELD_UNIFORMS);
  const smear = link(gl, vertex, buildSmearFragmentShader(tuning), SMEAR_UNIFORMS);
  const silk = link(gl, vertex, buildSilkFragmentShader(tuning), SILK_UNIFORMS);
  const compose = link(gl, vertex, buildCompositeFragmentShader(tuning), COMPOSITE_UNIFORMS);
  gl.deleteShader(vertex);

  const buffer = gl.createBuffer();

  const programs = [field, smear, silk, compose];
  const releaseAll = () => {
    for (const p of programs) if (p) gl.deleteProgram(p.program);
    if (buffer) gl.deleteBuffer(buffer);
  };
  if (!field || !smear || !silk || !compose || !buffer) {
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
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  let fieldTarget: Target | null = null;
  let smearTarget: Target | null = null;
  let silkTarget: Target | null = null;
  let cssW = 0;
  let cssH = 0;
  let work = { w: 0, h: 0 };
  let coarse = { w: 0, h: 0 };
  let ready = false;
  let rects: readonly Rect[] = [];

  function allocate(w: number, h: number): boolean {
    deleteTarget(gl, fieldTarget);
    deleteTarget(gl, smearTarget);
    deleteTarget(gl, silkTarget);
    coarse = fieldSize({ w, h }, tuning.fieldScale);
    fieldTarget = createTarget(gl, coarse.w, coarse.h, gl.LINEAR); // smooth fields, upsampled by the smear
    smearTarget = createTarget(gl, w, h, gl.LINEAR);
    silkTarget = createTarget(gl, w, h, gl.LINEAR); // upscaled bilinearly by the composite
    return !!fieldTarget && !!smearTarget && !!silkTarget;
  }

  function bindTexture(unit: number, target: Target) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
  }

  return {
    resize(w, h, ratio, lean = false) {
      const limit = lean ? tuning.lean : tuning;
      const size = canvasSize(w, h, ratio, limit.maxDpr, limit.pixelBudget);
      if (canvas.width !== size.width || canvas.height !== size.height) {
        canvas.width = size.width; // clears the canvas, so the caller draws right after
        canvas.height = size.height;
      }
      const next = workingSize(size.width, size.height, limit.maxWorkingSide);
      if (!fieldTarget || !smearTarget || !silkTarget || next.w !== work.w || next.h !== work.h) {
        work = next;
        ready = allocate(next.w, next.h);
      }
      cssW = Math.max(1, w);
      cssH = Math.max(1, h);
    },

    setCopyRects(next) {
      rects = next;
    },

    render(clock, grainFrame = 0) {
      if (!ready || !fieldTarget || !smearTarget || !silkTarget || gl.isContextLost()) return;
      const aspect = cssW / cssH;
      const win = coverWindow(aspect, tuning.anchorX);
      const phase = loopPhase(clock, tuning.loopSeconds);
      const maxLen = maxStreakPx(work.h, win, tuning.streak, tuning.streakReach);

      // A: field
      gl.bindFramebuffer(gl.FRAMEBUFFER, fieldTarget.framebuffer);
      gl.viewport(0, 0, coarse.w, coarse.h);
      gl.useProgram(field.program);
      gl.uniform2f(field.uniforms.uRes, coarse.w, coarse.h);
      gl.uniform2f(field.uniforms.uWinOff, win.offX, win.offY);
      gl.uniform2f(field.uniforms.uWinSize, win.sizeX, win.sizeY);
      gl.uniform1f(field.uniforms.uPhase, phase);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // B: smear
      gl.bindFramebuffer(gl.FRAMEBUFFER, smearTarget.framebuffer);
      gl.viewport(0, 0, work.w, work.h);
      gl.useProgram(smear.program);
      bindTexture(0, fieldTarget);
      gl.uniform1i(smear.uniforms.uField, 0);
      gl.uniform2f(smear.uniforms.uRes, work.w, work.h);
      gl.uniform2f(smear.uniforms.uWinOff, win.offX, win.offY);
      gl.uniform2f(smear.uniforms.uWinSize, win.sizeX, win.sizeY);
      gl.uniform1f(smear.uniforms.uMaxLen, maxLen);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // B2: silk
      gl.bindFramebuffer(gl.FRAMEBUFFER, silkTarget.framebuffer);
      gl.useProgram(silk.program);
      bindTexture(0, smearTarget);
      gl.uniform1i(silk.uniforms.uSmear, 0);
      gl.uniform2f(silk.uniforms.uRes, work.w, work.h);
      gl.uniform1f(silk.uniforms.uGap, maxLen / tuning.licSteps);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // C: composite to the canvas
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(compose.program);
      bindTexture(0, silkTarget);
      gl.uniform1i(compose.uniforms.uImage, 0);
      gl.uniform2f(compose.uniforms.uRes, canvas.width, canvas.height);
      const seed = grainSeed(grainFrame);
      gl.uniform2f(compose.uniforms.uGrainSeed, seed.x, seed.y);
      const scale = canvas.width / cssW;
      gl.uniform4fv(compose.uniforms.uRects, biasSlots(rects, cssW, cssH, scale, tuning.bias));
      gl.uniform1f(compose.uniforms.uFeather, biasFeatherPx(cssW, cssH, scale, tuning.bias));
      gl.uniform1f(compose.uniforms.uMelt, meltAt(clock, tuning.loopSeconds, tuning.stillPhase, tuning.melt.times));
      gl.uniform1f(compose.uniforms.uCell, cellPx(tuning.melt.cellPx, scale));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },

    dispose() {
      ready = false;
      if (gl.isContextLost()) return;
      deleteTarget(gl, fieldTarget);
      deleteTarget(gl, smearTarget);
      deleteTarget(gl, silkTarget);
      fieldTarget = null;
      smearTarget = null;
      silkTarget = null;
      releaseAll();
    },
  };
}
