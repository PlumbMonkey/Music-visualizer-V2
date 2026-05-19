import type { Palette } from "@/lib/visualizer/palette";
import type { VisualParams } from "@/lib/visualizer/types";

// ---------------------------------------------------------------------------
// Public config for the kaleidoscope / particle system
// ---------------------------------------------------------------------------
export type KaleidoscopeConfig = {
  /** Background fill alpha per frame — lower = longer trails (0.01–0.2) */
  trailIntensity: number;
  /** Number of mirror segments (2–12, even numbers work best) */
  segments: number;
  /** Multiplier applied to all audio-derived params */
  audioSensitivity: number;
  /** How fast the hue cycles — independent from rotation speed */
  colorSpeed: number;
  /** How fast the kaleidoscope pattern physically rotates */
  rotSpeed: number;
  /** Firefly Nebula mode population (10–200) */
  fireflyCount: number;
  /** Firefly agitation — scales random Perlin/impulse velocity added each frame (treble-linked) */
  fireflyChaosFactor: number;
  /** Centripetal gravity — acceleration pulling fireflies toward center (bass-linked) */
  fireflyGravity: number;
  /** Velocity retention on boundary bounce (0 = dead stop, 1 = fully elastic) */
  fireflyBounciness: number;
  /** Beat-shake intensity — shake is only applied on a beat; 0 = no shake, 5 = extreme */
  shakeIntensity: number;
};

export const DEFAULT_KALEIDO_CONFIG: KaleidoscopeConfig = {
  trailIntensity: 0.025,
  segments: 8,
  audioSensitivity: 1.5,
  colorSpeed: 1.0,
  rotSpeed: 1.0,
  fireflyCount: 60,
  fireflyChaosFactor: 0.5,
  fireflyGravity: 0.3,
  fireflyBounciness: 0.72,
  shakeIntensity: 1.0,
};

export type RenderMode = "neural-strings" | "geometric-pulse" | "fractal-warp" | "firefly-nebula";

// ---------------------------------------------------------------------------
// Perlin noise (classic 2D, Ken Perlin's improved permutation)
// ---------------------------------------------------------------------------
class PerlinNoise {
  private readonly perm: Uint8Array;

  constructor() {
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = p[i]; p[i] = p[j]; p[j] = t;
    }
    this.perm = new Uint8Array(512);
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
  }

  noise2D(x: number, y: number): number {
    const X = Math.floor(x) & 255;
    const Y = Math.floor(y) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const u = fade(xf);
    const v = fade(yf);
    const aa = this.perm[this.perm[X]     + Y];
    const ab = this.perm[this.perm[X]     + Y + 1];
    const ba = this.perm[this.perm[X + 1] + Y];
    const bb = this.perm[this.perm[X + 1] + Y + 1];
    return lerp(v,
      lerp(u, grad(aa, xf,     yf    ), grad(ba, xf - 1, yf    )),
      lerp(u, grad(ab, xf,     yf - 1), grad(bb, xf - 1, yf - 1))
    );
  }
}

function fade(t: number)  { return t * t * t * (t * (t * 6 - 15) + 10); }
function lerp(t: number, a: number, b: number) { return a + t * (b - a); }
function grad(hash: number, x: number, y: number) {
  const h = hash & 3;
  const u = h < 2 ? x : y;
  const v = h < 2 ? y : x;
  return ((h & 1) ? -u : u) + ((h & 2) ? -v : v);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function rgbToHue(r: number, g: number, b: number): number {
  // r, g, b in 0–1 range
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 0.0001) return 270;
  let h: number;
  if (max === r)      h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else                h = (r - g) / d + 4;
  h = h * 60;
  return h < 0 ? h + 360 : h;
}

// ---------------------------------------------------------------------------
// Firefly type — used by Firefly Nebula mode
// Stored in polar coords within the source wedge, exactly like particles.
// ---------------------------------------------------------------------------
type Firefly = {
  r: number; theta: number;      // polar position within source wedge
  vr: number; vtheta: number;    // polar velocity
  size: number;                  // base glow radius (1.5–4.5 px)
  hueOffset: number;             // per-firefly hue shift
  phase: number;                 // twinkling oscillation phase [0, 2π]
  phaseSpeed: number;            // twinkling rate per frame
};

// ---------------------------------------------------------------------------
// Particle type — stored in polar coords (r, theta) within the source wedge
// ---------------------------------------------------------------------------
type Particle = {
  /** Radial distance from centre (pixels) */
  r: number;
  /** Angle within the source wedge [0, angleStep] */
  theta: number;
  /** Previous r / theta for trail lines */
  pr: number;
  ptheta: number;
  /** Polar velocities */
  vr: number;
  vtheta: number;
  hueOffset: number;
  size: number;
};

const PARTICLE_COUNT = 1400;
const NOISE_SCALE = 0.003;

// ---------------------------------------------------------------------------
// VisualEngine — Canvas 2D kaleidoscope with Perlin-noise particle flow field
// ---------------------------------------------------------------------------
export class VisualEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  // Three independent layer buffers — Core (bass), Web (mid), Cloud (treble)
  // Each has its own trail persistence and is stamped with its own rotation offset.
  private layerCore:  HTMLCanvasElement; private layerCoreCtx:  CanvasRenderingContext2D;
  private layerWeb:   HTMLCanvasElement; private layerWebCtx:   CanvasRenderingContext2D;
  private layerCloud: HTMLCanvasElement; private layerCloudCtx: CanvasRenderingContext2D;
  /** Wedge buffer — holds the extracted source wedge before stamping */
  private wedgeCanvas: HTMLCanvasElement;
  private wedgeCtx: CanvasRenderingContext2D;
  /** Bloom buffer — blurred copy of the display composited back with additive blending */
  private bloomCanvas: HTMLCanvasElement;
  private bloomCtx: CanvasRenderingContext2D;
  /** Shared kaleidoscope rotation (radians) — all layers stamp at the same angle so the
   *  pattern stays unified. Content differences (trail fades, drawing content) provide
   *  the visual layering without ghosting / out-of-sync artifacts. */
  private rotKaleido = 0;
  /** Latest raw FFT bin data threaded from AudioEngine each frame */
  private fftData: Uint8Array | null = null;

  private viewWidth = 1;
  private viewHeight = 1;
  private resolutionScale = 1;
  private pixelRatio = 1;
  private width = 1;
  private height = 1;
  /** Square oversized buffer dimension: Math.ceil(Math.hypot(width, height)).
   *  Layer buffers and wedge canvas are this size so a particle at polar radius
   *  bufferSize/2 (= display half-diagonal) can land in any direction without
   *  being clipped by the buffer edge. */
  private bufferSize = 1;

  private particles: Particle[] = [];
  private fireflies: Firefly[] = [];
  private perlin = new PerlinNoise();
  private config: KaleidoscopeConfig = { ...DEFAULT_KALEIDO_CONFIG };
  private mode: RenderMode = "neural-strings";

  /** Current cycling hue in degrees */
  private hue = 0;
  /** Accumulated noise time offset */
  private noiseTime = 0;
  /** Per-frame shake offsets driven by bass */
  private shakeX = 0;
  private shakeY = 0;
  /** Palette-derived hue offset (set from the chosen palette's first colour) */
  private paletteHue = 270;

  constructor(private mount: HTMLElement, palette: Palette) {
    const canvas = document.createElement("canvas");
    canvas.style.position = "absolute";
    canvas.style.top = "0";
    canvas.style.left = "0";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    mount.appendChild(canvas);
    this.canvas = canvas;

    const layerCore  = document.createElement("canvas"); this.layerCore  = layerCore;
    const layerWeb   = document.createElement("canvas"); this.layerWeb   = layerWeb;
    const layerCloud = document.createElement("canvas"); this.layerCloud = layerCloud;

    const wedgeCanvas = document.createElement("canvas");
    this.wedgeCanvas = wedgeCanvas;

    const bloomCanvas = document.createElement("canvas");
    this.bloomCanvas = bloomCanvas;

    const ctx          = canvas.getContext("2d");
    const layerCoreCtx  = layerCore.getContext("2d");
    const layerWebCtx   = layerWeb.getContext("2d");
    const layerCloudCtx = layerCloud.getContext("2d");
    const wedgeCtx     = wedgeCanvas.getContext("2d");
    const bloomCtx     = bloomCanvas.getContext("2d");
    if (!ctx || !layerCoreCtx || !layerWebCtx || !layerCloudCtx || !wedgeCtx || !bloomCtx)
      throw new Error("Canvas 2D is not available in this browser/device.");
    this.ctx          = ctx;
    this.layerCoreCtx  = layerCoreCtx;
    this.layerWebCtx   = layerWebCtx;
    this.layerCloudCtx = layerCloudCtx;
    this.wedgeCtx     = wedgeCtx;
    this.bloomCtx     = bloomCtx;

    this.setPalette(palette);
    this.resize(mount.clientWidth, mount.clientHeight);
    this.initParticles();
    this.initFireflies();
  }

  // -------------------------------------------------------------------------
  // Public API (matches previous VisualEngine interface)
  // -------------------------------------------------------------------------

  setPalette(palette: Palette) {
    this.paletteHue = rgbToHue(...palette.colors[0]);
    this.hue = this.paletteHue;
  }

  resize(width: number, height: number) {
    this.viewWidth = Math.max(1, Math.floor(width));
    this.viewHeight = Math.max(1, Math.floor(height));
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.applyRenderSize();
    this.initParticles();  // re-scatter to new bounds
    this.initFireflies();
  }

  setResolutionScale(scale: number) {
    const next = Math.min(1, Math.max(0.5, scale));
    if (Math.abs(next - this.resolutionScale) < 0.001) return;
    this.resolutionScale = next;
    this.applyRenderSize();
    this.initParticles();
    this.initFireflies();
  }

  getResolutionScale() { return this.resolutionScale; }
  getRenderSize()      { return { width: this.width, height: this.height }; }

  /** Update kaleidoscope / particle config from the UI sliders. */
  setKaleidoscopeConfig(config: Partial<KaleidoscopeConfig>) {
    const prevSegments     = this.config.segments;
    const prevFireflyCount = this.config.fireflyCount;
    this.config = { ...this.config, ...config };
    if (config.segments !== undefined && config.segments !== prevSegments) {
      this.initParticles();
      this.initFireflies();
    }
    if (config.fireflyCount !== undefined && config.fireflyCount !== prevFireflyCount) {
      this.initFireflies();
    }
  }

  /** Switch between visualization render modes. Clears all offscreen buffers to avoid artifacts. */
  setMode(mode: RenderMode) {
    this.mode = mode;
    // Layer buffers are bufferSize×bufferSize; bloom/wedge differ but clearing the larger
    // dim is always safe (clearRect clips to canvas bounds automatically).
    const bsz = this.bufferSize;
    for (const c of [this.layerCoreCtx, this.layerWebCtx, this.layerCloudCtx, this.wedgeCtx]) {
      c.clearRect(0, 0, bsz, bsz);
    }
    this.bloomCtx.clearRect(0, 0, this.width, this.height);
    // Initialise fireflies lazily when entering the mode for the first time
    if (mode === "firefly-nebula" && this.fireflies.length !== this.config.fireflyCount) {
      this.initFireflies();
    }
  }

  render(_time: number, params: VisualParams, beat: boolean, fftData?: Uint8Array) {
    this.fftData = fftData ?? null;
    const { segments, audioSensitivity, colorSpeed, rotSpeed, trailIntensity } = this.config;
    const W = this.width;
    const H = this.height;
    const cx = W / 2;
    const cy = H / 2;

    const bass   = clamp(params.pulse, 0, 1);
    const mid    = clamp((params.warp - 1.2) / 1.2, 0, 1);
    const treble = clamp((params.glow - 1.0) / 0.8, 0, 1);

    this.hue = (this.hue + colorSpeed * (0.4 + mid * 3.0)) % 360;

    // Beat-gated shake — only fires on a beat hit; shakeIntensity=0 disables entirely.
    // Using beat (bass threshold event) rather than continuous bass prevents constant jitter.
    if (beat && this.config.shakeIntensity > 0) {
      const shakeAmt = this.config.shakeIntensity * audioSensitivity * 7;
      this.shakeX = (Math.random() - 0.5) * shakeAmt;
      this.shakeY = (Math.random() - 0.5) * shakeAmt;
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
    }

    const beatScale = beat ? 1.025 : 1.0;
    const bassScale = 1.0 + bass * audioSensitivity * 0.05;
    const speedMult = 1 + treble * audioSensitivity * 3.5;

    // --- Advance shared kaleidoscope rotation ---------------------------------
    // rotSpeed controls spin rate; bass gives a reactive acceleration kick.
    // colorSpeed is used only for hue cycling (separated from rotation).
    this.rotKaleido = (this.rotKaleido + rotSpeed * (0.006 + bass * 0.012)) % (Math.PI * 2);

    // --- Fade each layer at its own trail persistence rate ----------------------
    // destination-out reduces the alpha of existing pixels so layers become
    // transparent (not black). With lighter compositing in stampLayer, transparent
    // areas contribute nothing and colored areas add vibrantly.
    // Must fill the full oversized buffer (not just W×H) or un-faded regions
    // outside the display bounds will bleed into the wedge stamp as rotation advances.
    const bsz       = this.bufferSize;
    const fadeCore  = trailIntensity * 0.55;
    const fadeWeb   = trailIntensity;
    const fadeCloud = Math.min(1, trailIntensity * 1.8);
    for (const [lCtx, alpha] of [
      [this.layerCoreCtx,  fadeCore ],
      [this.layerWebCtx,   fadeWeb  ],
      [this.layerCloudCtx, fadeCloud],
    ] as [CanvasRenderingContext2D, number][]) {
      lCtx.globalCompositeOperation = "destination-out";
      lCtx.fillStyle = `rgba(0,0,0,${alpha})`;
      lCtx.fillRect(0, 0, bsz, bsz);
      lCtx.globalCompositeOperation = "source-over";
    }

    // Pulsing radial gradient drawn into the core (bass) layer only
    this.drawBaseLayer();

    // Fill all three layer buffers from the active render mode
    switch (this.mode) {
      case "neural-strings":
        this.renderNeuralStrings(bass, mid, treble, speedMult);
        break;
      case "geometric-pulse":
        this.renderGeometricPulse(bass, mid, treble, beat, speedMult);
        break;
      case "fractal-warp":
        this.renderFractalWarp(bass, mid, treble, beat, params.warp);
        break;
      case "firefly-nebula":
        this.renderFireflyNebula(bass, mid, treble);
        break;
    }

    // --- Composite: stamp each layer with its own independent rotation ----------
    const ctx = this.ctx;
    const angleStep = (Math.PI * 2) / segments;

    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.translate(cx + this.shakeX, cy + this.shakeY);
    ctx.scale(beatScale * bassScale, beatScale * bassScale);

    this.stampLayer(this.layerCore,  segments, angleStep, this.rotKaleido);
    this.stampLayer(this.layerWeb,   segments, angleStep, this.rotKaleido);
    this.stampLayer(this.layerCloud, segments, angleStep, this.rotKaleido);

    ctx.restore();
    this.applyBloom(W, H, treble);
  }

  dispose() {
    this.canvas.remove();
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private applyRenderSize() {
    this.width  = Math.max(1, Math.floor(this.viewWidth  * this.pixelRatio * this.resolutionScale));
    this.height = Math.max(1, Math.floor(this.viewHeight * this.pixelRatio * this.resolutionScale));
    // Square oversized buffer — large enough to hold content at any rotation angle.
    // A particle at polar radius D/2 (display half-diagonal) reaches every display corner;
    // since D = ceil(hypot(W,H)), even r = D/2 at theta = 0 yields x = D/2 + D/2 = D,
    // which is exactly at the buffer edge rather than beyond it.
    this.bufferSize = Math.ceil(Math.hypot(this.width, this.height));
    // Display canvas and bloom buffer: exact display resolution
    this.canvas.width      = this.width;       this.canvas.height      = this.height;
    this.bloomCanvas.width = this.width;       this.bloomCanvas.height = this.height;
    // Layer buffers + wedge scratch: oversized square so no content is ever clipped
    for (const c of [this.layerCore, this.layerWeb, this.layerCloud, this.wedgeCanvas]) {
      c.width = this.bufferSize; c.height = this.bufferSize;
    }
  }

  private initParticles() {
    // All particles live in polar space within [0, angleStep].
    // maxR = bufferSize/2 = display half-diagonal: particles fill to every screen corner.
    const angleStep = (Math.PI * 2) / this.config.segments;
    const maxR = this.bufferSize / 2;
    this.particles = Array.from({ length: PARTICLE_COUNT }, () => {
      const r     = Math.random() * maxR;
      const theta = Math.random() * angleStep;
      return { r, theta, pr: r, ptheta: theta, vr: 0, vtheta: 0,
               hueOffset: (Math.random() - 0.5) * 80,
               size: 0.5 + Math.random() * 1.5 };
    });
  }

  private initFireflies() {
    const angleStep = (Math.PI * 2) / this.config.segments;
    const maxR = this.bufferSize / 2;
    const count = Math.max(10, Math.min(200, Math.round(this.config.fireflyCount)));
    this.fireflies = Array.from({ length: count }, () => {
      const r     = (0.06 + Math.random() * 0.88) * maxR;
      const theta = Math.random() * angleStep;
      return {
        r, theta,
        vr:         (Math.random() - 0.5) * 1.4,
        vtheta:     (Math.random() - 0.5) * 0.007,
        size:       1.5 + Math.random() * 3.0,
        hueOffset:  (Math.random() - 0.5) * 120,
        phase:      Math.random() * Math.PI * 2,
        phaseSpeed: 0.018 + Math.random() * 0.038,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Polar → canvas Cartesian conversion (always produces a point inside wedge)
  // ---------------------------------------------------------------------------
  private polarToXY(r: number, theta: number): [number, number] {
    // All layer content is centered at the buffer center (bufferSize/2, bufferSize/2).
    // The display canvas receives a centered stamp, so everything lines up.
    const bcx = this.bufferSize / 2;
    return [
      bcx + r * Math.cos(theta),
      bcx + r * Math.sin(theta),
    ];
  }

  // ---------------------------------------------------------------------------
  // Stamp one layer onto the display canvas with a per-layer rotation offset.
  // Extracts the source wedge [0, angleStep] then mirrors it N times.
  // ---------------------------------------------------------------------------
  private stampLayer(
    layer: HTMLCanvasElement,
    segments: number, angleStep: number, rotOffset: number
  ) {
    // All layer buffers and the wedge canvas are bufferSize × bufferSize squares.
    // Their content is centered at (bcx, bcx). Drawing them at offset (-bcx, -bcx)
    // relative to the (already-translated) display ctx origin aligns buffer center
    // with display center, making the oversized content fill all four screen corners.
    const bsz = this.bufferSize;
    const bcx = bsz / 2;   // = display half-diagonal ≈ farthest corner from display center

    // Extract the source wedge from the oversized layer into the wedge scratch buffer.
    const wCtx = this.wedgeCtx;
    wCtx.clearRect(0, 0, bsz, bsz);
    wCtx.save();
    wCtx.translate(bcx, bcx);            // pivot at buffer center
    wCtx.beginPath();
    wCtx.moveTo(0, 0);
    wCtx.arc(0, 0, bcx, 0, angleStep);   // clip radius = bcx (full buffer half-width)
    wCtx.closePath();
    wCtx.clip();
    wCtx.drawImage(layer, -bcx, -bcx);   // draw layer centered at buffer center
    wCtx.restore();

    // Stamp the wedge N times onto the display canvas.
    // ctx is already translated to (displayW/2 + shakeX, displayH/2 + shakeY).
    // Drawing the oversized wedge at (-bcx, -bcx) places its center at the display
    // center; because bcx > displayW/2 and bcx > displayH/2, all display corners
    // are always covered regardless of rotation angle or shake offset.
    const ctx = this.ctx;
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < segments; i++) {
      ctx.save();
      if (i % 2 === 0) {
        ctx.rotate(rotOffset + angleStep * i);
      } else {
        ctx.rotate(rotOffset + angleStep * (i + 1));
        ctx.scale(1, -1);
      }
      ctx.drawImage(this.wedgeCanvas, -bcx, -bcx);  // oversized canvas, centered at display origin
      ctx.restore();
    }
    ctx.globalCompositeOperation = "source-over";
  }

  // ---------------------------------------------------------------------------
  // Bloom / glow post-process — neon bleed via additive blending
  // ---------------------------------------------------------------------------
  private applyBloom(W: number, H: number, treble: number) {
    // Blur radius and opacity scale with the treble band (the "Glow" param)
    const blurPx  = (8 + treble * 20).toFixed(1);   // 8–28 px
    const opacity =  0.22 + treble * 0.38;            // 0.22–0.60

    // Draw the fully-composited display canvas into the bloom buffer with blur
    this.bloomCtx.clearRect(0, 0, W, H);
    this.bloomCtx.filter = `blur(${blurPx}px)`;
    this.bloomCtx.drawImage(this.canvas, 0, 0);
    this.bloomCtx.filter = "none";

    // Additively blend the blurred copy back onto the display for neon glow
    this.ctx.save();
    this.ctx.globalCompositeOperation = "lighter";
    this.ctx.globalAlpha = opacity;
    this.ctx.drawImage(this.bloomCanvas, 0, 0);
    this.ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // FFT → radial gradient: bass bins drive hot colors (gold/red) at center,
  // treble bins drive cool colors (blue/violet) at the edge.
  // Falls back to a palette-hue HSL gradient when no audio is connected.
  // ---------------------------------------------------------------------------
  private buildFFTGradient(
    ctx: CanvasRenderingContext2D, cx: number, cy: number, maxR: number
  ): CanvasGradient {
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, maxR);
    const fft  = this.fftData;
    const STOPS = 10;

    for (let s = 0; s <= STOPS; s++) {
      const t = s / STOPS;  // 0 = center (bass), 1 = edge (treble)

      let mag: number;
      if (fft && fft.length > 0) {
        // Square-root mapping gives more stops to bass (perceptually louder)
        const binIdx = Math.min(fft.length - 1, Math.floor(Math.sqrt(t) * fft.length * 0.68));
        mag = fft[binIdx] / 255;
      } else {
        // No audio: gentle static glow
        mag = 0.15 * (1 - t * 0.7);
      }

      // Hot (gold=30°) → cool (violet=270°) across the radius
      const hue   = 30 + t * 240;
      const lit   = 12 + mag * 58;
      const alpha = 0.03 + mag * 0.30;
      grad.addColorStop(t, `hsla(${hue | 0},100%,${lit | 0}%,${alpha.toFixed(3)})`);
    }
    return grad;
  }

  // ---------------------------------------------------------------------------
  // Base layer — FFT-mapped radial gradient painted into the Core layer
  // ---------------------------------------------------------------------------
  private drawBaseLayer() {
    const bcx = this.bufferSize / 2;
    const lCtx = this.layerCoreCtx;
    // Gradient centered at the oversized buffer center, radius = bcx (display half-diagonal)
    const grad = this.buildFFTGradient(lCtx, bcx, bcx, bcx);
    lCtx.fillStyle = grad;
    lCtx.fillRect(0, 0, this.bufferSize, this.bufferSize);
  }

  // ---------------------------------------------------------------------------
  // Mode: Neural Strings — polar-coordinate Perlin flow field, three layers
  // Core  (bass)   → large glow blobs around each particle
  // Web   (mid)    → connection lines forming the neural mesh
  // Cloud (treble) → fine bright particle trails
  // ---------------------------------------------------------------------------
  private renderNeuralStrings(
    bass: number, mid: number, treble: number, speedMult: number
  ) {
    const { audioSensitivity, segments } = this.config;
    const cx = this.bufferSize / 2, cy = cx;  // buffer center (square)
    const cCtx  = this.layerCoreCtx;   // bass glow layer
    const wCtx  = this.layerWebCtx;    // mid connection web
    const clCtx = this.layerCloudCtx;  // treble fine particles
    const angleStep = (Math.PI * 2) / segments;
    const maxR = cx;  // = bufferSize/2 = display half-diagonal
    const breathe = 1.0 + bass * audioSensitivity * 0.22 + mid * audioSensitivity * 0.1;

    this.noiseTime += 0.004;
    for (const ctx of [cCtx, wCtx, clCtx]) { ctx.lineCap = "round"; ctx.lineJoin = "round"; }

    const connDistSq = (maxR * 0.055) ** 2;

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.pr = p.r; p.ptheta = p.theta;

      const nx = p.r * Math.cos(p.theta) * NOISE_SCALE + this.noiseTime;
      const ny = p.r * Math.sin(p.theta) * NOISE_SCALE + this.noiseTime * 0.71;
      const noiseA = this.perlin.noise2D(nx, ny);
      const noiseB = this.perlin.noise2D(nx * 2.1 + 5.3, ny * 2.1 - 3.1);

      p.vr     = p.vr     * 0.78 + (noiseA * 2.2 + (bass - 0.5) * 1.8) * speedMult;
      p.vtheta = p.vtheta * 0.78 + noiseB * 0.018 * speedMult;
      p.r     += p.vr;
      p.theta += p.vtheta;

      if (p.r > maxR)          { p.r = maxR;       p.vr     *= -0.6; }
      if (p.r < 0)             { p.r = 0;          p.vr      = Math.abs(p.vr); }
      if (p.theta > angleStep) { p.theta = angleStep; p.vtheta *= -0.6; }
      if (p.theta < 0)         { p.theta = 0;         p.vtheta  = Math.abs(p.vtheta); }

      const [px1, py1] = this.polarToXY(p.pr * breathe, p.ptheta);
      const [px2, py2] = this.polarToXY(p.r  * breathe, p.theta);
      const hue = (this.hue + p.hueOffset) % 360;
      const L   = 52 + treble * 28;

      // Core layer — large bass-reactive glow aura
      cCtx.beginPath(); cCtx.moveTo(px1, py1); cCtx.lineTo(px2, py2);
      cCtx.strokeStyle = `hsla(${hue},100%,${L}%,${(0.12 + bass * audioSensitivity * 0.18).toFixed(3)})`;
      cCtx.lineWidth = p.size * (2.0 + bass * audioSensitivity * 4.0);
      cCtx.stroke();

      // Cloud layer — fine treble-reactive bright strokes
      clCtx.beginPath(); clCtx.moveTo(px1, py1); clCtx.lineTo(px2, py2);
      clCtx.strokeStyle = `hsla(${hue},100%,${L + 15}%,${(0.5 + treble * 0.42).toFixed(3)})`;
      clCtx.lineWidth = p.size * (0.4 + treble * audioSensitivity * 1.1);
      clCtx.stroke();

      // Web layer — connection lines between nearby particles (mid-reactive)
      for (let j = i + 1; j < Math.min(i + 14, this.particles.length); j++) {
        const q = this.particles[j];
        const dr = p.r - q.r;
        const dt = (p.theta - q.theta) * p.r;
        const dSq = dr * dr + dt * dt;
        if (dSq < connDistSq) {
          const t = 1 - Math.sqrt(dSq) / Math.sqrt(connDistSq);
          const [qx, qy] = this.polarToXY(q.r * breathe, q.theta);
          wCtx.beginPath(); wCtx.moveTo(px2, py2); wCtx.lineTo(qx, qy);
          wCtx.strokeStyle = `hsla(${(hue + (this.hue + q.hueOffset)) * 0.5 | 0},100%,72%,${(t * mid * 0.65).toFixed(3)})`;
          wCtx.lineWidth = t * (0.8 + mid * audioSensitivity * 2.0);
          wCtx.stroke();
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Mode: Geometric Pulse — polar concentric arcs split across three layers
  // Core  (bass)   → inner 3 rings  (i = 0–2)
  // Web   (mid)    → middle 4 rings + radial spokes (i = 3–6)
  // Cloud (treble) → outer 3 rings  (i = 7–9)
  // ---------------------------------------------------------------------------
  private renderGeometricPulse(
    bass: number, mid: number, treble: number, beat: boolean, speedMult: number
  ) {
    const { audioSensitivity, segments } = this.config;
    const cx = this.bufferSize / 2, cy = cx;  // buffer center (square)
    const cCtx  = this.layerCoreCtx;
    const wCtx  = this.layerWebCtx;
    const clCtx = this.layerCloudCtx;
    const angleStep = (Math.PI * 2) / segments;

    const breathe = 1.0
      + bass   * audioSensitivity * 0.28
      + mid    * audioSensitivity * 0.14
      + treble * audioSensitivity * 0.08;

    this.noiseTime += 0.006 * speedMult;
    // bufferSize/2 = display half-diagonal; rings at 90% reach just inside the corners
    const maxR = cx * 0.9;
    for (const ctx of [cCtx, wCtx, clCtx]) { ctx.lineCap = "round"; ctx.lineJoin = "round"; }

    for (let i = 0; i < 10; i++) {
      const t      = i / 9;
      const isCore  = i < 3;
      const isWeb   = i >= 3 && i < 7;
      const band    = isCore ? bass : isWeb ? mid : treble;
      const layerCtx = isCore ? cCtx : isWeb ? wCtx : clCtx;

      const r    = maxR * (t * 0.85 + 0.08) * breathe
                 * (0.80 + band * audioSensitivity * 0.5)
                 * (beat && isCore ? 1.12 : 1.0);
      const rot  = this.noiseTime * (i % 2 === 0 ? 1 : -1) * (0.18 + i * 0.07);
      const hue  = (this.hue + i * 28) % 360;
      const alpha = 0.4 + band * 0.6;
      const lw   = 1.2 + band * audioSensitivity * 3.0;

      // Arc drawn fully within the source wedge [0, angleStep]
      const steps = 60;
      layerCtx.beginPath();
      for (let j = 0; j <= steps; j++) {
        const theta = (j / steps) * angleStep + rot;
        const x = cx + r * Math.cos(theta), y = cy + r * Math.sin(theta);
        if (j === 0) layerCtx.moveTo(x, y); else layerCtx.lineTo(x, y);
      }
      layerCtx.strokeStyle = `hsla(${hue}, 100%, 80%, ${(alpha * 0.4).toFixed(3)})`;
      layerCtx.lineWidth = lw * 3.5;
      layerCtx.stroke();
      layerCtx.strokeStyle = `hsla(${hue}, 100%, ${55 + treble * 32}%, ${alpha.toFixed(3)})`;
      layerCtx.lineWidth = lw;
      layerCtx.stroke();

      // Radial spokes only on the web (mid) layer
      if (isWeb) {
        const spokeCount = 3 + i;
        wCtx.strokeStyle = `hsla(${(hue + 60) % 360}, 100%, 70%, ${(alpha * 0.35).toFixed(3)})`;
        wCtx.lineWidth = lw * 0.5;
        for (let s = 0; s < spokeCount; s++) {
          const theta = (s / spokeCount) * angleStep + rot;
          wCtx.beginPath();
          wCtx.moveTo(cx, cy);
          wCtx.lineTo(cx + r * Math.cos(theta), cy + r * Math.sin(theta));
          wCtx.stroke();
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Mode: Fractal Warp — polar recursive tree drawn simultaneously into all layers
  // Core  (bass)   → thick glow pass (heavy, slow, outer aura)
  // Web   (mid)    → structural lines (mid-weight branch skeleton)
  // Cloud (treble) → fine bright tips (snappy, high-frequency shimmer)
  // ---------------------------------------------------------------------------
  private renderFractalWarp(
    bass: number, mid: number, treble: number, beat: boolean, warpParam: number
  ) {
    const { audioSensitivity, segments } = this.config;
    const cx = this.bufferSize / 2, cy = cx;  // buffer center (square)
    const cCtx  = this.layerCoreCtx;
    const wCtx  = this.layerWebCtx;
    const clCtx = this.layerCloudCtx;
    const angleStep = (Math.PI * 2) / segments;

    this.noiseTime += 0.005;
    const warp        = clamp(warpParam, 0.5, 3.0);
    const branchAngle = (0.2 + mid * 0.3) * warp * 0.6;
    const branchScale = 0.60 + bass * 0.14;
    const maxDepth    = 6;
    const breathe     = 1.0 + bass * audioSensitivity * 0.30 + mid * audioSensitivity * 0.12;
    // cx = bufferSize/2 = display half-diagonal; branches scale from display center to corners
    const baseLen     = cx * (0.14 + bass * 0.06) * breathe * (beat ? 1.12 : 1.0);
    const spinOffset  = (this.noiseTime * (0.25 + treble * 0.6)) % (angleStep * 0.9);
    for (const ctx of [cCtx, wCtx, clCtx]) ctx.lineCap = "round";

    // Single traversal draws to all three layers simultaneously
    const drawBranch = (x: number, y: number, angle: number, len: number, depth: number): void => {
      if (depth <= 0 || len < 1.5) return;
      const nx = x + Math.cos(angle) * len;
      const ny = y + Math.sin(angle) * len;
      const t   = 1 - depth / maxDepth;
      const hue = (this.hue + t * 160 + depth * 25) % 360;

      // Core: thick bass glow aura
      cCtx.beginPath(); cCtx.moveTo(x, y); cCtx.lineTo(nx, ny);
      cCtx.strokeStyle = `hsla(${hue}, 100%, 60%, ${(0.3 - t * 0.2 + bass * 0.25).toFixed(3)})`;
      cCtx.lineWidth = Math.max(0.5, depth * 1.5 + bass * audioSensitivity * 3.5);
      cCtx.stroke();

      // Web: mid structural skeleton
      wCtx.beginPath(); wCtx.moveTo(x, y); wCtx.lineTo(nx, ny);
      wCtx.strokeStyle = `hsla(${hue}, 100%, 72%, ${(0.5 - t * 0.3 + mid * 0.3).toFixed(3)})`;
      wCtx.lineWidth = Math.max(0.3, depth * 0.8 + mid * audioSensitivity * 1.5);
      wCtx.stroke();

      // Cloud: fine treble tips
      clCtx.beginPath(); clCtx.moveTo(x, y); clCtx.lineTo(nx, ny);
      clCtx.strokeStyle = `hsla(${hue}, 100%, ${55 + treble * 38}%, ${(0.8 - t * 0.55).toFixed(3)})`;
      clCtx.lineWidth = Math.max(0.2, depth * 0.4 + treble * audioSensitivity * 0.8);
      clCtx.stroke();

      const noiseA = this.perlin.noise2D(nx * 0.012 + this.noiseTime, ny * 0.012) * 0.4;
      drawBranch(nx, ny, angle - branchAngle + noiseA, len * branchScale, depth - 1);
      drawBranch(nx, ny, angle + branchAngle + noiseA, len * branchScale, depth - 1);
    };

    const numRoots = 3 + Math.round(mid * 2);
    for (let i = 0; i < numRoots; i++) {
      const rootAngle = (i / numRoots) * angleStep * 0.88 + spinOffset;
      drawBranch(cx, cy, rootAngle, baseLen, maxDepth);
    }
  }

  // ---------------------------------------------------------------------------
  // Mode: Firefly Nebula — point-light fireflies with audio-reactive glow
  // Core  (bass)   → soft radial gradient glow blob per firefly
  // Web   (mid)    → neural spark lines between nearby pairs
  // Cloud (treble) → crisp bright center dot per firefly
  // ---------------------------------------------------------------------------
  private renderFireflyNebula(bass: number, mid: number, treble: number) {
    const { audioSensitivity } = this.config;
    const cx = this.bufferSize / 2, cy = cx;  // buffer center (square)
    const angleStep = (Math.PI * 2) / this.config.segments;
    const maxR = cx;  // = bufferSize/2 = display half-diagonal
    const cCtx  = this.layerCoreCtx;
    const wCtx  = this.layerWebCtx;
    const clCtx = this.layerCloudCtx;

    const jitter    = treble * audioSensitivity * this.config.fireflyChaosFactor;
    const glowScale = 1.0 + bass * audioSensitivity * 2.8;
    const sparkDistSq = (maxR * 0.14) ** 2;

    // Cache Cartesian positions so the spark pass doesn't re-convert
    const pos: [number, number][] = [];

    for (const ff of this.fireflies) {
      // Twinkling oscillation
      ff.phase = (ff.phase + ff.phaseSpeed) % (Math.PI * 2);
      const twinkle = 0.6 + 0.4 * Math.sin(ff.phase);

      // Treble jitter — random impulse (snappy, high-frequency feel)
      ff.vr     += (Math.random() - 0.5) * jitter * 1.2;
      ff.vtheta += (Math.random() - 0.5) * jitter * 0.005;

      // Centripetal gravity — pulls radially toward center, bass-amplified
      ff.vr -= this.config.fireflyGravity * (0.008 + bass * 0.025);

      // Velocity damping so they don't accelerate without bound
      ff.vr     *= 0.94;
      ff.vtheta *= 0.94;

      ff.r     += ff.vr;
      ff.theta += ff.vtheta;

      // Boundary bounces — bounciness controls velocity retention (0=dead, 1=elastic)
      const bounce = this.config.fireflyBounciness;
      // Circular outer boundary
      if (ff.r > maxR)          { ff.r = maxR;          ff.vr     *= -bounce; }
      if (ff.r < maxR * 0.03)   { ff.r = maxR * 0.03;   ff.vr      = Math.abs(ff.vr) * bounce; }
      // Wedge angular boundaries
      if (ff.theta > angleStep) { ff.theta = angleStep;  ff.vtheta *= -bounce; }
      if (ff.theta < 0)         { ff.theta = 0;          ff.vtheta  = Math.abs(ff.vtheta) * bounce; }

      const [x, y] = this.polarToXY(ff.r, ff.theta);
      pos.push([x, y]);

      const hue   = (this.hue + ff.hueOffset) % 360;
      const glowR = ff.size * glowScale * twinkle;
      const bboxR = glowR * 9;

      // Core: soft radial gradient glow blob (bass-driven size)
      const grad = cCtx.createRadialGradient(x, y, 0, x, y, bboxR);
      grad.addColorStop(0,   `hsla(${hue | 0}, 100%, 80%, ${(0.45 * twinkle).toFixed(3)})`);
      grad.addColorStop(0.3, `hsla(${hue | 0}, 100%, 58%, ${(0.18 * twinkle).toFixed(3)})`);
      grad.addColorStop(1,   `hsla(${hue | 0}, 100%, 45%, 0)`);
      cCtx.fillStyle = grad;
      cCtx.fillRect(x - bboxR, y - bboxR, bboxR * 2, bboxR * 2);

      // Cloud: crisp bright center dot (treble-brightened)
      clCtx.beginPath();
      clCtx.arc(x, y, Math.max(0.8, glowR * 0.55), 0, Math.PI * 2);
      clCtx.fillStyle = `hsla(${hue | 0}, 100%, 95%, ${(0.85 + treble * 0.15).toFixed(3)})`;
      clCtx.fill();
    }

    // Web: neural spark lines between nearby firefly pairs (mid-reactive opacity)
    const n = this.fireflies.length;
    wCtx.lineCap = "round";
    for (let i = 0; i < n; i++) {
      const fi = this.fireflies[i];
      const [xi, yi] = pos[i];
      for (let j = i + 1; j < n; j++) {
        const fj = this.fireflies[j];
        // Polar arc-length distance approximation (avoids trig in the hot loop)
        const dr  = fi.r - fj.r;
        const dth = (fi.theta - fj.theta) * ((fi.r + fj.r) * 0.5);
        if (dr * dr + dth * dth < sparkDistSq) {
          const t = 1 - (dr * dr + dth * dth) / sparkDistSq;
          const [xj, yj] = pos[j];
          const hue = (this.hue + (fi.hueOffset + fj.hueOffset) * 0.5) % 360;
          wCtx.beginPath();
          wCtx.moveTo(xi, yi);
          wCtx.lineTo(xj, yj);
          wCtx.strokeStyle = `hsla(${hue | 0}, 100%, 72%, ${(t * t * (0.25 + mid * 0.65)).toFixed(3)})`;
          wCtx.lineWidth = t * 1.4;
          wCtx.stroke();
        }
      }
    }
  }
}

function clamp(v: number, lo: number, hi: number) { return Math.min(hi, Math.max(lo, v)); }

