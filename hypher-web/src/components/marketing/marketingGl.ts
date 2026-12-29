// Compiling and linking for the hero's two WebGL1 pictures: the light (longExposureRenderer.ts) and the mark's screen (loopLight.ts).

export interface Program<U extends string> {
  program: WebGLProgram;
  uniforms: Record<U, WebGLUniformLocation | null>;
}

function warn(...args: unknown[]) {
  if (process.env.NODE_ENV !== "production") console.warn("[marketing]", ...args);
}

export function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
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

export function link<U extends string>(
  gl: WebGLRenderingContext,
  vertex: WebGLShader,
  fragmentSource: string,
  names: readonly U[],
  attributes: readonly string[] = ["aPos"],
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
  attributes.forEach((name, at) => gl.bindAttribLocation(program, at, name));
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
