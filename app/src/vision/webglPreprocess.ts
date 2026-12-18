import type { ContrastSettings } from '../config/modelConfig';

export interface LetterboxMeta {
  scale: number;
  padX: number;
  padY: number;
  srcWidth: number;
  srcHeight: number;
  inputSize: number;
}

export interface PreprocessResult {
  tensorData: Float32Array;
  letterbox: LetterboxMeta;
  prepassMs: number;
  backend: 'webgl2' | 'cpu-fallback';
  previewBitmap?: ImageBitmap;
}

const VERTEX_SHADER_SRC = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
}
`;

const FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;

uniform sampler2D u_image;
uniform float u_contrast;
uniform float u_gamma;
uniform float u_blackPoint;
uniform float u_whitePoint;
uniform int u_enabled;

in vec2 v_uv;
out vec4 outColor;

void main() {
  vec3 rgb = texture(u_image, v_uv).rgb;
  if (u_enabled == 1) {
    float span = max(u_whitePoint - u_blackPoint, 0.05);
    vec3 stretched = clamp((rgb - u_blackPoint) / span, 0.0, 1.0);
    vec3 contrasted = clamp((stretched - 0.5) * u_contrast + 0.5, 0.0, 1.0);
    rgb = pow(max(contrasted, vec3(0.0001)), vec3(u_gamma));
  }
  outColor = vec4(rgb, 1.0);
}
`;

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create WebGL shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile error: ${info ?? 'unknown'}`);
  }
  return shader;
}

/**
 * Runs <2 ms GPU contrast/gamma fog-cut stretch + letterboxing directly inside Worker 1.
 * Falls back cleanly to OffscreenCanvas 2D if WebGL2 in Worker is unavailable.
 */
export class FogContrastPreprocessor {
  private readonly inputSize: number;
  private readonly canvas: OffscreenCanvas;
  private readonly gl: WebGL2RenderingContext | null;
  private readonly ctx2d: OffscreenCanvasRenderingContext2D | null = null;

  private program: WebGLProgram | null = null;
  private texture: WebGLTexture | null = null;
  private vao: WebGLVertexArrayObject | null = null;

  private uContrastLoc: WebGLUniformLocation | null = null;
  private uGammaLoc: WebGLUniformLocation | null = null;
  private uBlackLoc: WebGLUniformLocation | null = null;
  private uWhiteLoc: WebGLUniformLocation | null = null;
  private uEnabledLoc: WebGLUniformLocation | null = null;

  private readonly pixelBuf: Uint8Array;
  private readonly nchwBuf: Float32Array;

  public readonly backend: 'webgl2' | 'cpu-fallback';

  constructor(inputSize: number) {
    this.inputSize = inputSize;
    this.canvas = new OffscreenCanvas(inputSize, inputSize);
    this.pixelBuf = new Uint8Array(inputSize * inputSize * 4);
    this.nchwBuf = new Float32Array(3 * inputSize * inputSize);

    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      desynchronized: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });

    if (gl) {
      this.gl = gl;
      this.backend = 'webgl2';
      this.initWebGL(gl);
    } else {
      this.gl = null;
      this.backend = 'cpu-fallback';
      this.ctx2d = this.canvas.getContext('2d', { willReadFrequently: true });
    }
  }

  private initWebGL(gl: WebGL2RenderingContext): void {
    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);

    const program = gl.createProgram();
    if (!program) throw new Error('Failed to create WebGL program');
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(program);
      throw new Error(`Program link error: ${info ?? 'unknown'}`);
    }

    gl.useProgram(program);
    this.program = program;

    // Fullscreen quad
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );

    const aPosLoc = gl.getAttribLocation(program, 'a_pos');
    gl.enableVertexAttribArray(aPosLoc);
    gl.vertexAttribPointer(aPosLoc, 2, gl.FLOAT, false, 0, 0);
    this.vao = vao;

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.texture = texture;

    this.uContrastLoc = gl.getUniformLocation(program, 'u_contrast');
    this.uGammaLoc = gl.getUniformLocation(program, 'u_gamma');
    this.uBlackLoc = gl.getUniformLocation(program, 'u_blackPoint');
    this.uWhiteLoc = gl.getUniformLocation(program, 'u_whitePoint');
    this.uEnabledLoc = gl.getUniformLocation(program, 'u_enabled');

    const uImageLoc = gl.getUniformLocation(program, 'u_image');
    gl.uniform1i(uImageLoc, 0);
  }

  public process(
    bitmap: ImageBitmap,
    contrast: ContrastSettings,
    returnPreview: boolean
  ): PreprocessResult {
    const t0 = performance.now();
    const srcW = bitmap.width;
    const srcH = bitmap.height;
    const N = this.inputSize;

    const scale = Math.min(N / srcW, N / srcH);
    const scaledW = Math.round(srcW * scale);
    const scaledH = Math.round(srcH * scale);
    const padX = Math.floor((N - scaledW) / 2);
    const padY = Math.floor((N - scaledH) / 2);

    const letterbox: LetterboxMeta = {
      scale,
      padX,
      padY,
      srcWidth: srcW,
      srcHeight: srcH,
      inputSize: N,
    };

    if (this.gl && this.program) {
      this.runWebGLPass(bitmap, contrast, padX, padY, scaledW, scaledH);
    } else {
      this.runCpuFallbackPass(bitmap, contrast, padX, padY, scaledW, scaledH);
    }

    const previewBitmap = returnPreview
      ? this.canvas.transferToImageBitmap()
      : undefined;

    const prepassMs = performance.now() - t0;
    return {
      tensorData: this.nchwBuf,
      letterbox,
      prepassMs,
      backend: this.backend,
      previewBitmap,
    };
  }

  private runWebGLPass(
    bitmap: ImageBitmap,
    contrast: ContrastSettings,
    padX: number,
    padY: number,
    scaledW: number,
    scaledH: number
  ): void {
    const gl = this.gl!;
    const N = this.inputSize;

    // Fill letterbox background with YOLO standard 114/255 gray
    gl.viewport(0, 0, N, N);
    gl.clearColor(114 / 255, 114 / 255, 114 / 255, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // GL viewport origin is bottom-left; padY is top padding in upright space
    const glPadY = N - padY - scaledH;
    gl.viewport(padX, glPadY, scaledW, scaledH);

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);

    gl.uniform1f(this.uContrastLoc, contrast.contrast);
    gl.uniform1f(this.uGammaLoc, contrast.gamma);
    gl.uniform1f(this.uBlackLoc, contrast.blackPoint);
    gl.uniform1f(this.uWhiteLoc, contrast.whitePoint);
    gl.uniform1i(this.uEnabledLoc, contrast.enabled ? 1 : 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Read bottom-up RGBA pixels and pack directly into top-down NCHW Float32 tensor
    gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, this.pixelBuf);

    const planeSize = N * N;
    const gOffset = planeSize;
    const bOffset = planeSize * 2;
    const inv255 = 1 / 255;

    for (let y = 0; y < N; y++) {
      const srcRowStart = (N - 1 - y) * N * 4;
      const dstRowStart = y * N;
      for (let x = 0; x < N; x++) {
        const s = srcRowStart + x * 4;
        const d = dstRowStart + x;
        this.nchwBuf[d] = this.pixelBuf[s] * inv255;
        this.nchwBuf[gOffset + d] = this.pixelBuf[s + 1] * inv255;
        this.nchwBuf[bOffset + d] = this.pixelBuf[s + 2] * inv255;
      }
    }
  }

  private runCpuFallbackPass(
    bitmap: ImageBitmap,
    contrast: ContrastSettings,
    padX: number,
    padY: number,
    scaledW: number,
    scaledH: number
  ): void {
    const ctx = this.ctx2d;
    if (!ctx) throw new Error('No 2D fallback context available in Worker');
    const N = this.inputSize;

    ctx.fillStyle = 'rgb(114, 114, 114)';
    ctx.fillRect(0, 0, N, N);
    ctx.drawImage(bitmap, padX, padY, scaledW, scaledH);

    const imgData = ctx.getImageData(0, 0, N, N);
    const data = imgData.data;
    const planeSize = N * N;
    const span = Math.max(contrast.whitePoint - contrast.blackPoint, 0.05);

    for (let i = 0; i < planeSize; i++) {
      const s = i * 4;
      for (let c = 0; c < 3; c++) {
        let v = data[s + c] / 255;
        if (contrast.enabled) {
          v = Math.min(1, Math.max(0, (v - contrast.blackPoint) / span));
          v = Math.min(1, Math.max(0, (v - 0.5) * contrast.contrast + 0.5));
          v = Math.pow(Math.max(v, 0.0001), contrast.gamma);
          data[s + c] = Math.round(v * 255);
        }
        this.nchwBuf[c * planeSize + i] = v;
      }
    }
    if (contrast.enabled) {
      ctx.putImageData(imgData, 0, 0);
    }
  }
}
