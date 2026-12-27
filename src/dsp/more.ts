/** Second set of effect kernels: live (no-wait) pitch correction, vintage compressors, multiband, shapers, reverbs with ducking and shimmer, moving filters, harmony voices. */
import type { Kernel, KP, Transport } from './kernels.ts';
import { RANGES, type TuneParams } from './autotune.ts';
import { PitchDetector } from './pitch.ts';
import { PsolaCore } from './psola.ts';
import { nearestNote, SCALES } from './scales.ts';
type F32 = Float32Array;
const db = (x: number) => 10 ** (x / 20), todb = (x: number) => 20 * Math.log10(Math.max(x, 1e-7)), coef = (ms: number, sr: number) => (ms <= 0.01 ? 1 : 1 - Math.exp(-1 / ((ms / 1000) * sr))), clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const FULL = 1200;

/** Changes pitch by reading a short delay line faster or slower and stepping by whole cycles of the voice, so the sound comes out about 5 ms after it goes in. */
export class LiveShift implements Kernel {
  latency: number; protected L = new Float32Array(16384); protected R = new Float32Array(16384); protected w = 0; protected ratio = 1; protected period = 0; private D = 60; private old = 0; private x = 0; private X = 1; protected mix = 1;
  protected det: PitchDetector; protected mono = new Float32Array(16384); private gone = 0;
  constructor(protected sr: number, p: KP) { this.latency = Math.round(sr * 0.005); const [a, b] = RANGES[p?.range] ?? RANGES.Auto; this.det = new PitchDetector(sr, a, b); if (p && p.semi !== undefined) this.set(p); }
  set(p: KP) { this.ratio = 2 ** (((p.semi || 0) + (p.cents || 0) / 100) / 12); this.mix = (p.mix ?? 100) / 100; }
  /** Length of one cycle of the voice right now, or 0 when there is no clear note. */
  protected cycle() { const w = this.det.win, s = this.w - w; if (s < 0) return 0; for (let i = 0; i < w; i++) { const k = (s + i) & 16383; this.mono[k] = (this.L[k] + this.R[k]) * 0.5; } let e = 0; for (let i = 0; i < 512; i++) e += this.mono[(this.w - 512 + i) & 16383] ** 2; return e / 512 > 4e-6 ? this.det.detect(this.mono, s, 16383).period : 0; }
  protected hop() { const p = this.cycle(); if (p) { this.period = p; this.gone = 0; } else if (++this.gone > 4) this.period = 0; }
  private read(b: F32, d: number) { const q = this.w - d, i = Math.floor(q), f = q - i, a = b[(i - 1) & 16383], c = b[i & 16383], e = b[(i + 1) & 16383], g = b[(i + 2) & 16383]; return c + 0.5 * f * (e - a + f * (2 * a - 5 * c + 4 * e - g + f * (3 * (c - e) + g - a))); }
  process(a: F32, b: F32, c: F32, d: F32, n: number) {
    const lo = 48;
    for (let i = 0; i < n; i++) {
      this.L[this.w & 16383] = a[i]; this.R[this.w & 16383] = b[i]; if ((this.w & 255) === 0) this.hop();
      const T = this.period || this.sr * 0.012; this.D += 1 - this.ratio; if (this.x > 0) { this.old += 1 - this.ratio; this.x--; }
      if (this.x <= 0) { if (this.D < lo) { this.old = this.D; this.D += T; this.X = this.x = Math.max(8, Math.round(Math.min(T * 0.6, 220, 44 / Math.max(0.01, this.ratio - 1)))); } else if (this.D > lo + T + 4) { this.old = this.D; this.D -= T; this.X = this.x = Math.max(8, Math.round(Math.min(T * 0.6, 220, 44 / Math.max(0.01, this.ratio - 1)))); } }
      let l = this.read(this.L, Math.max(3, this.D)), r = this.read(this.R, Math.max(3, this.D)); if (this.x > 0) { const f = this.x / this.X, k = f * f * (3 - 2 * f), o = Math.max(3, this.old); l += (this.read(this.L, o) - l) * k; r += (this.read(this.R, o) - r) * k; }
      const m = this.mix; c[i] = l * m + a[i] * (1 - m); d[i] = r * m + b[i] * (1 - m); this.w++;
    }
  }
}
/** AutoTune for hearing yourself while you sing: decides from what it has already heard, so nothing has to wait. */
export class LiveTune extends LiveShift {
  private p!: TuneParams; private h = [0, 0, 0]; private note = -1; private corr = 0; private miss = 9; seen = 0; aim = 0;
  constructor(sr: number, p: KP) { super(sr, { range: p.range } as any); this.set(p); }
  set(p: KP) { this.p = { ...this.p, ...p } as TuneParams; this.mix = (this.p.mix ?? 100) / 100; }
  protected hop() {
    if (this.w < this.det.win) return; const q = { period: this.cycle() };
    const S = this.p.strength / 100, v = q.period ? 69 + 12 * Math.log2(this.sr / q.period / 440) : 0; if (!v || S <= 0) { if (++this.miss > 4) { this.note = -1; this.period = 0; this.corr *= 0.7; this.seen = 0; } this.ratio = 2 ** (this.corr / 12); return; }
    const fresh = this.miss > 4; this.miss = 0; this.h = fresh ? [v, v, v] : [this.h[1], this.h[2], v]; const m = [...this.h].sort((a, b) => a - b)[1]; this.period = q.period; this.seen = m;
    const cand = nearestNote(m, this.p.key, this.p.scale); if (this.note < 0 || (cand !== this.note && Math.abs(cand - m) + 0.15 < Math.abs(this.note - m))) this.note = cand; this.aim = this.note;
    const want = clamp((this.note - m) * (1 - (1 - S) ** 2.2), -1.6, 1.6), tau = (this.p.retune * (1 - 0.85 * S ** 3)) / 1000, g = tau < 0.003 ? 1 : 1 - Math.exp(-256 / this.sr / tau); this.corr = fresh ? want * 0.6 : this.corr + (want - this.corr) * g; this.ratio = 2 ** (this.corr / 12);
  }
  meter() { return [this.seen, this.aim]; }
}

/** Compressors modelled on how the classic designs behave: opto, FET, feedback and guitar pedal. */
export class Vintage implements Kernel {
  latency = 0; private e = 0; private slow = 0; private rms = 0; private last = 0; private gr = 0; private p: KP;
  constructor(private sr: number, p: KP, private kind: 'opto' | 'fet' | 'fbk' | 'pedal') { this.p = p; }
  set(p: KP) { this.p = p; }
  process(a: F32, b: F32, c: F32, d: F32, n: number) {
    const p = this.p, sr = this.sr, k = this.kind; let thr = -20, ratio = 4, at = 10, rl = 200, knee = 6, pre = 1, post = 1;
    if (k === 'opto') { thr = -p.red; ratio = p.mode === 1 ? 12 : 3.2; at = 10; rl = 60; knee = 14; post = db(p.gain); }
    else if (k === 'fet') { const A = clamp(p.att, 1, 7), R = clamp(p.rel, 1, 7); pre = db(p.input); thr = -16; ratio = [4, 8, 12, 20][p.ratio] ?? 4; at = 0.8 * (0.02 / 0.8) ** ((A - 1) / 6); rl = 1100 * (50 / 1100) ** ((R - 1) / 6); knee = 3; post = db(p.gain); }
    else if (k === 'fbk') { thr = p.thr - 20; ratio = p.ratio; at = p.att; rl = p.rel; knee = 5; post = db(p.gain); }
    else { thr = -12 - p.sus; ratio = 10; at = 4; rl = 260; knee = 8; post = db(p.level + 4 + p.sus * 0.55); }
    const ka = coef(at, sr), kr = coef(rl, sr), ks = coef(rl * 9, sr), kq = coef(4, sr), sl = 1 / ratio - 1, fb = Math.min(8, ratio - 1); let mg = 0;
    for (let i = 0; i < n; i++) {
      const l = a[i] * pre, r = b[i] * pre, x = Math.max(Math.abs(l), Math.abs(r)), y = k === 'fbk' ? this.last : x; this.rms += (y * y - this.rms) * kq;
      const lv = todb(k === 'fet' || k === 'fbk' ? Math.max(y * 0.8, Math.sqrt(this.rms) * 1.2) : Math.sqrt(this.rms) * 1.35), o = lv - thr; let g = 0; const s = k === 'fbk' ? -fb : sl;
      if (o > knee / 2) g = o * s; else if (o > -knee / 2) g = (s * (o + knee / 2) ** 2) / (2 * knee); if (g < -40) g = -40;
      // the opto cell lets go quickly at first and slowly after long squeezing
      if (k === 'opto') { this.slow += (g - this.slow) * (g < this.slow ? ks * 3 : ks); const t = Math.min(g, this.slow * 0.6); this.e += (t - this.e) * (t < this.e ? ka : kr); } else this.e += (g - this.e) * (g < this.e ? ka : kr);
      const G = db(this.e); let L = l * G, R = r * G; if (k === 'fet') { L = L / (1 + 0.04 * L * L); R = R / (1 + 0.04 * R * R); } this.last = Math.max(Math.abs(L), Math.abs(R)); c[i] = L * post; d[i] = R * post; if (this.e < mg) mg = this.e;
    }
    this.gr = mg;
  }
  meter() { return [this.gr]; }
}
/** Two-pole filter pair used for band splitting. */
class LR {
  private g = 0; private a = 0; private r = 0; private p0 = 0; private p1 = 0; private q0 = 0; private q1 = 0; private u0 = 0; private u1 = 0; constructor(private sr: number, f: number) { this.set(f); }
  set(f: number) { const g = Math.tan((Math.PI * clamp(f, 20, this.sr * 0.45)) / this.sr); this.g = g; this.r = g + Math.SQRT2; this.a = 1 / (1 + g * this.r); }
  /** Fourth-order split. lo + hi is flat apart from phase. */ lo = 0; hi = 0;
  tick(x: number) { const g = this.g, a = this.a, r = this.r; let h = (x - r * this.p0 - this.p1) * a, b = g * h + this.p0; const l = g * b + this.p1, h1 = h; this.p0 = g * h + b; this.p1 = g * b + l; h = (l - r * this.q0 - this.q1) * a; b = g * h + this.q0; const lo = g * b + this.q1; this.q0 = g * h + b; this.q1 = g * b + lo; this.lo = lo; h = (h1 - r * this.u0 - this.u1) * a; b = g * h + this.u0; const l3 = g * b + this.u1; this.u0 = g * h + b; this.u1 = g * b + l3; this.hi = h; }
  /** Only the phase shift of the split, which one filter can do on its own. */
  ap(x: number) { const g = this.g, h = (x - this.r * this.p0 - this.p1) * this.a, b = g * h + this.p0, l = g * b + this.p1; this.p0 = g * h + b; this.p1 = g * b + l; return x - 2 * Math.SQRT2 * b; }
}
export class MultiComp implements Kernel {
  latency = 0; private f: LR[][]; private e = [0, 0, 0, 0]; private rms = [0, 0, 0, 0]; private p: KP; private gr = [0, 0, 0, 0];
  constructor(private sr: number, p: KP) { this.f = [0, 1].map(() => Array.from({ length: 6 }, () => new LR(sr, 1000))); this.p = p; this.set(p); }
  set(p: KP) { this.p = p; const x = [p.x0, p.x1, p.x2].map((v, i, q) => Math.max(v, i ? q[i - 1] * 1.1 : 20)); for (const c of this.f) [0, 1, 2, 1, 2, 2].forEach((k, i) => c[i].set(x[k])); }
  private G = new Float64Array([1, 1, 1, 1]); private to = new Float64Array([1, 1, 1, 1]); private st = new Float64Array(4); private sl2 = new Float64Array(8);
  process(a: F32, b: F32, c: F32, d: F32, n: number) {
    // levels are followed on every sample, gains are worked out every eighth and glide in between
    const p = this.p, sr = this.sr, V = this.sl2, R8 = 8, solo = !!(p.s0 || p.s1 || p.s2 || p.s3), kq = coef(6, sr), pi = db(p.input), po = db(p.out); this.gr[0] = this.gr[1] = this.gr[2] = this.gr[3] = 0;
    for (let i0 = 0; i0 < n; i0 += R8) { const m = Math.min(n, i0 + R8);
      for (let k = 0; k < 4; k++) { const sl = 1 / p['q' + k] - 1, o = 10 * Math.log10(this.rms[k] * 1.8 + 1e-12) - p['t' + k], g = o > 3 ? o * sl : o > -3 ? (sl * (o + 3) ** 2) / 12 : 0, co = 1 - (1 - coef(p[(g < this.e[k] ? 'a' : 'r') + k], sr)) ** R8; this.e[k] += (g - this.e[k]) * co; if (this.e[k] < this.gr[k]) this.gr[k] = this.e[k]; this.to[k] = db(this.e[k]) * (solo && !p['s' + k] ? 0 : db(p['g' + k])); this.st[k] = (this.to[k] - this.G[k]) / R8; }
      for (let i = i0; i < m; i++) {
        for (let ch = 0; ch < 2; ch++) { const f = this.f[ch], x = (ch ? b[i] : a[i]) * pi, z = ch * 4; f[0].tick(x); V[z] = f[4].ap(f[3].ap(f[0].lo)); f[1].tick(f[0].hi); V[z + 1] = f[5].ap(f[1].lo); f[2].tick(f[1].hi); V[z + 2] = f[2].lo; V[z + 3] = f[2].hi; }
        let L = 0, R = 0; for (let k = 0; k < 4; k++) { const x = V[k], y = V[k + 4], q = Math.max(x * x, y * y); this.rms[k] += (q - this.rms[k]) * kq; const G = (this.G[k] += this.st[k]); L += x * G; R += y * G; }
        c[i] = L * po; d[i] = R * po;
      }
    }
  }
  meter() { return [Math.min(...this.gr)]; }
}
/** Makes attacks sharper or softer and tails longer or shorter. */
export class Shaper implements Kernel {
  latency = 0; private f = 0; private s = 0; private q = 0; private g = 1; private p: KP; constructor(private sr: number, p: KP) { this.p = p; } set(p: KP) { this.p = p; }
  process(a: F32, b: F32, c: F32, d: F32, n: number) {
    const sr = this.sr, f1 = coef(0.6, sr), f2 = coef(35, sr), s1 = coef(28, sr), s2 = coef(45, sr), l2 = coef(420, sr), sm = coef(1, sr), T = this.p.trans / 100, S = this.p.sus / 100, out = db(this.p.out ?? 0);
    for (let i = 0; i < n; i++) { const x = Math.max(Math.abs(a[i]), Math.abs(b[i])); this.f += (x - this.f) * (x > this.f ? f1 : f2); this.s += (x - this.s) * (x > this.s ? s1 : s2); this.q += (x - this.q) * (x > this.q ? f1 : l2); const at = clamp(todb(this.f + 1e-5) - todb(this.s + 1e-5), 0, 18), tl = clamp(todb(this.q + 1e-5) - todb(this.f + 1e-5), 0, 24), g = db(clamp(at * T * 1.1 + tl * S * 0.7, -30, 18)); this.g += (g - this.g) * sm; c[i] = a[i] * this.g * out; d[i] = b[i] * this.g * out; }
  }
}
/** Turns down whistling, harsh rings that stick out of the 1.5 to 8 kHz range. */
export class Squeal implements Kernel {
  latency = 0; private s: Float64Array[]; private e: Float64Array; private g: Float64Array; private K: Float64Array; private p: KP;
  constructor(private sr: number, p: KP) { this.K = Float64Array.from({ length: 10 }, (_, i) => Math.tan((Math.PI * 1500 * 2 ** (i * 0.27)) / sr)); this.s = [0, 1].map(() => new Float64Array(20)); this.e = new Float64Array(10); this.g = new Float64Array(10); this.p = p; } set(p: KP) { this.p = p; }
  process(a: F32, b: F32, c: F32, d: F32, n: number) {
    const amt = this.p.amount / 100, ke = coef(12, this.sr), kg = coef(25, this.sr), K = this.K, k = 1 / 5.5, kg8 = 1 - (1 - kg) ** 8;
    for (let i = 0; i < n; i++) {
      if ((i & 7) === 0) { let m = 0; for (let j = 0; j < 10; j++) m += this.e[j]; m = m / 10 + 1e-9; for (let j = 0; j < 10; j++) { const over = 10 * Math.log10((this.e[j] + 1e-12) / m) - 3.5, want = over > 0 ? 1 - db(-Math.min(24, over * 2.6) * amt) : 0; this.g[j] += (want - this.g[j]) * kg8; } } let L = a[i], R = b[i];
      for (let j = 0; j < 10; j++) { const G = K[j], A = 1 / (1 + G * (G + k)); let en = 0; for (let ch = 0; ch < 2; ch++) { const s = this.s[ch], x = ch ? b[i] : a[i], h = (x - (G + k) * s[2 * j] - s[2 * j + 1]) * A, bp = G * h + s[2 * j], lp = G * bp + s[2 * j + 1]; s[2 * j] = G * h + bp; s[2 * j + 1] = G * bp + lp; const v = bp * k; en += v * v; if (ch) R -= v * this.g[j]; else L -= v * this.g[j]; } this.e[j] += (en - this.e[j]) * ke; }
      c[i] = L; d[i] = R;
    }
  }
}
/** A filter moved by the loudness of the sound, by a slow wave, or both. */
export class EnvFilter implements Kernel {
  latency = 0; private e = 0; private ph = 0; private s = new Float64Array(4); private p: KP; private fc = 0; constructor(private sr: number, p: KP) { this.p = p; } set(p: KP) { this.p = p; }
  process(a: F32, b: F32, c: F32, d: F32, n: number) {
    const p = this.p, at = coef(4, this.sr), rl = coef(p.rel ?? 180, this.sr), w = (p.mix ?? 100) / 100, k = 1 / Math.max(0.5, p.q), dr = 1 + (p.drive ?? 0) / 100 * 9, dn = 1 / dr ** 0.6, up = p.dir === 1 ? -1 : 1, o = db(p.out ?? 0), mk = p.type === 2 ? 3 + p.q * 0.5 : 1, kf = coef(2, this.sr);
    for (let i = 0; i < n; i++) {
      const x = Math.max(Math.abs(a[i]), Math.abs(b[i])); this.e += (x - this.e) * (x > this.e ? at : rl); this.ph += p.rate / this.sr; if (this.ph >= 1) this.ph -= 1; const oct = up * Math.min(1, this.e * 4) * (p.sens / 100) * 4.5 + Math.sin(2 * Math.PI * this.ph) * (p.depth / 100) * 2, f = clamp(p.freq * 2 ** oct, 40, this.sr * 0.42); this.fc = this.fc ? this.fc + (f - this.fc) * kf : f;
      const g = Math.tan((Math.PI * this.fc) / this.sr), A = 1 / (1 + g * (g + k)), s = this.s, T = p.type; for (let ch = 0; ch < 2; ch++) { const dry = ch ? b[i] : a[i], y = dr > 1 ? Math.tanh(dry * dr) * dn : dry, j = ch * 2, h = (y - (g + k) * s[j] - s[j + 1]) * A, bp = g * h + s[j], lp = g * bp + s[j + 1]; s[j] = g * h + bp; s[j + 1] = g * bp + lp; const v = (T === 0 ? lp : T === 1 ? h : bp * k * 1.6 * mk) * w * o + dry * (1 - w); if (ch) d[i] = v; else c[i] = v; }
    }
  }
}
/** Six-stage phaser that sweeps between two frequencies you choose. */
export class SweepPhaser implements Kernel {
  latency = 0; private ph = 0; private z = [new Float64Array(6), new Float64Array(6)]; private fb = [0, 0]; private p: KP; constructor(private sr: number, p: KP) { this.p = p; } set(p: KP) { this.p = p; }
  process(a: F32, b: F32, c: F32, d: F32, n: number) { const p = this.p, w = p.mix / 100, F = (p.fb / 100) * 0.9, lo = Math.min(p.lo, p.hi), hi = Math.max(p.lo, p.hi), off = p.phase / 360; for (let i = 0; i < n; i++) { this.ph += p.rate / this.sr; if (this.ph >= 1) this.ph -= 1; for (let ch = 0; ch < 2; ch++) { const u = 0.5 - 0.5 * Math.cos(2 * Math.PI * (this.ph + ch * off)), f = clamp(lo * (hi / lo) ** u, 30, this.sr * 0.4), t = Math.tan((Math.PI * f) / this.sr), k = (t - 1) / (t + 1), x = ch ? b[i] : a[i]; let y = x + this.fb[ch] * F; const z = this.z[ch]; for (let j = 0; j < 6; j++) { const v = k * y + z[j]; z[j] = y - k * v; y = v; } this.fb[ch] = y; const o = x * (1 - w) + y * w; if (ch) d[i] = o; else c[i] = o; } } }
}
/** Widens lows and highs separately, and folds back to mono cleanly. */
export class Spreader implements Kernel {
  latency = 0; private x: LR[]; private z = new Float64Array(8); private m: LR; private p: KP; constructor(private sr: number, p: KP) { this.x = [new LR(sr, 500), new LR(sr, 500)]; this.m = new LR(sr, 500); this.p = p; this.set(p); } set(p: KP) { this.p = p; this.x.forEach(q => q.set(p.freq)); this.m.set(p.freq); }
  process(a: F32, b: F32, c: F32, d: F32, n: number) { const lo = this.p.lower / 100, hi = this.p.upper / 100, K = [0.62, -0.48, 0.71, -0.35, 0.55, -0.66, 0.42, -0.58], N = [1, 1, 1, 1, 1, 1, 1, 1]; void N; for (let i = 0; i < n; i++) { const mid = (a[i] + b[i]) * 0.5; let y = mid; for (let j = 0; j < 8; j++) { const v = K[j] * y + this.z[j]; this.z[j] = y - K[j] * v; y = v; } this.m.tick((y - mid) * 0.5); const sL = this.m.lo * lo + this.m.hi * hi; this.x[0].tick(a[i] - b[i]); const sd = (this.x[0].lo * lo + this.x[0].hi * hi) * 0.5; c[i] = a[i] + sL + sd; d[i] = b[i] - sL - sd; } }
}
/** Eight-line reverb with optional ducking and an octave-up shimmer in its tail. */
export class Verb implements Kernel {
  latency = 0; private B: F32[]; private N: number[]; private w = 0; private lp = new Float64Array(8); private hp = new Float64Array(8); private ph = 0; private ap: F32[]; private aN: number[]; private aw = 0; private env = 0; private duck = 0; private er: F32; private gr: F32; private gw = 0; private gp = 0; private p: KP; private out = [0, 0]; private tone = 0; private dc = 0; private dx = 0;
  constructor(private sr: number, p: KP, private shimmer: boolean) { const k = sr / 48000; this.N = [1687, 2053, 2389, 2777, 3167, 3559, 3967, 4337].map(x => Math.round(x * k)); this.B = this.N.map(() => new Float32Array(16384)); this.aN = [341, 503, 797, 1103].map(x => Math.round(x * k)); this.ap = this.aN.map(() => new Float32Array(4096)); this.er = new Float32Array(8192); this.gr = new Float32Array(16384); this.p = p; }
  set(p: KP) { this.p = p; }
  process(a: F32, b: F32, c: F32, d: F32, n: number) {
    const p = this.p, sr = this.sr, sh = this.shimmer, mix = p.mix / 100, size = sh ? 1 : 0.35 + (p.size / 100) * 0.9, T = sh ? 0.8 * (12 / 0.8) ** (p.tail / 100) : 0.25 * (7 / 0.25) ** (p.size / 100), dif = sh ? 0.35 + (p.diff / 100) * 0.4 : 0.6, mod = sh ? (p.mod / 100) * 26 : 5, G = this.N.map(x => 10 ** ((-3 * x * size) / (T * sr))), damp = coef(1000 / (2 * Math.PI * (sh ? 7500 : 8500)), sr), low = coef(1000 / (2 * Math.PI * 160), sr), refl = sh ? 0 : p.refl / 100, thr = p.thr ?? 0, amt = !sh && p.duck ? p.amount / 100 : 0, ka = coef(8, sr), kr = coef(260, sr), kd = coef(20, sr), M = 16383, taps = [441, 743, 1129, 1487, 1999, 2531], gN = 2048;
    for (let i = 0; i < n; i++) {
      const x = (a[i] + b[i]) * 0.5, aw = this.aw; this.er[aw & 8191] = x; let eL = 0, eR = 0; if (refl) for (let t = 0; t < 6; t++) { const v = this.er[(aw - Math.round((taps[t] * size * sr) / 48000)) & 8191] * 0.72 ** t; if (t & 1) eR += v; else eL += v; }
      let y = x; if (sh) { this.gr[this.gw & M] = this.out[0] * 0.5 + this.out[1] * 0.5; this.gp = (this.gp + 1) % gN; const f = (q: number) => { const v = this.gw - 2 * gN - 8 + q, k = Math.floor(v); return this.gr[k & M] + (this.gr[(k + 1) & M] - this.gr[k & M]) * (v - k); }, u = this.gp, v = (this.gp + gN / 2) % gN, h = (q: number) => Math.sin((Math.PI * q) / gN) ** 2; const oct = f(u * 1) * h(u) + f(v * 1) * h(v); this.tone += (oct - this.tone) * 0.35; const z = this.tone; this.dc = z - this.dx + 0.995 * this.dc; this.dx = z; y += this.dc * 0.55; this.gw++; }
      for (let k = 0; k < 4; k++) { const q = this.ap[k], v = q[(aw - this.aN[k]) & 4095], u = y - v * dif; q[aw & 4095] = u; y = v + u * dif; }
      this.ph += 0.7 / sr; if (this.ph >= 1) this.ph -= 1; let sum = 0; const o = TMP; for (let k = 0; k < 8; k++) { const D = this.N[k] * size + Math.sin(2 * Math.PI * (this.ph + k / 8)) * mod, q = this.w - D, j = Math.floor(q), f = q - j, v = this.B[k][j & M] + (this.B[k][(j + 1) & M] - this.B[k][j & M]) * f; this.lp[k] += (v - this.lp[k]) * damp; this.hp[k] += (this.lp[k] - this.hp[k]) * low; o[k] = (this.lp[k] - this.hp[k] * 0.35) * G[k]; sum += o[k]; }
      sum *= 0.25; for (let k = 0; k < 8; k++) this.B[k][this.w & M] = y * (k & 1 ? -0.5 : 0.5) + o[k] - sum; const wl = (o[0] + o[2] + o[4] + o[6]) * 0.62, wr = (o[1] + o[3] + o[5] + o[7]) * 0.62; this.out[0] = clamp(wl, -4, 4); this.out[1] = clamp(wr, -4, 4);
      let g = 1; if (amt) { const v = Math.max(Math.abs(a[i]), Math.abs(b[i])); this.env += (v - this.env) * (v > this.env ? ka : kr); const over = todb(this.env) > thr ? 1 : 0; this.duck += (over - this.duck) * (over ? kd : kr); g = 1 - this.duck * amt; }
      c[i] = a[i] * (1 - mix * 0.5) + (wl + eL * refl * 0.8) * mix * g; d[i] = b[i] * (1 - mix * 0.5) + (wr + eR * refl * 0.8) * mix * g; this.w++; this.aw++;
    }
  }
}
const TMP = new Float64Array(8);
/** Switches the sound on and off in time with the song. */
export class Gater implements Kernel {
  latency = 0; private t: Transport = { playing: false, ctx0: 0, pos0: 0, bpm: 120 }; private q: Transport[] = []; private g = 1; private p: KP; constructor(private sr: number, p: KP) { this.p = p; } set(p: KP) { this.p = p; } transport(t: Transport) { if (!t.playing) this.q = []; this.q.push(t); }
  process(a: F32, b: F32, c: F32, d: F32, n: number, t: number) { while (this.q.length && this.q[0].ctx0 <= t + n / this.sr) this.t = this.q.shift()!; const p = this.p, div = [0.125, 1 / 6, 0.25, 1 / 3, 0.5, 1][p.div] ?? 0.25, dep = p.depth / 100, len = (p.len ?? 50) / 100, k = coef(0.3 + (p.smooth ?? 20) * 0.12, this.sr), w = (p.mix ?? 100) / 100; for (let i = 0; i < n; i++) { const beat = ((this.t.playing ? this.t.pos0 + (t + i / this.sr - this.t.ctx0) : t + i / this.sr) * this.t.bpm) / 60, u = ((beat / div) % 1 + 1) % 1, on = u < len ? 1 : 1 - dep; this.g += (on - this.g) * k; const g = 1 - w + this.g * w; c[i] = a[i] * g; d[i] = b[i] * g; } }
}
/** Steps along the scale for each choice in the harmony menu. */
export const STEPS = [NaN, -7, -5, -4, -3, -2, 0, 2, 3, 4, 5, 7];
export function harmonyNote(m: number, step: number, key: number, scale: string): number { const s = scale === 'chromatic' ? SCALES.major : SCALES[scale] ?? SCALES.major, n = nearestNote(m, key, scale === 'chromatic' ? 'major' : scale), rel = n - key, oct = Math.floor(rel / 12), deg = Math.max(0, s.indexOf(((rel % 12) + 12) % 12)), t = deg + step, o2 = Math.floor(t / 7); return key + 12 * (oct + o2) + s[((t % 7) + 7) % 7] - n; }
class Voice extends PsolaCore {
  step = 0; key = 0; scale = 'major'; size = 1; private iv = 0; constructor(sr: number) { super(sr, 75, 1000, 6); this.wet = 1; this.dry = 0; }
  protected control(h: number) { const P = this.hRaw[h & 255]; if (P) this.iv = this.step === 0 ? 0.07 : harmonyNote(69 + 12 * Math.log2(this.sr / P / 440), this.step, this.key, this.scale); this.ratio = 2 ** (this.iv / 12); this.formant = this.size; }
}
/** Up to four extra singers made from the original voice, each a chosen step away in the song's scale. */
export class Harmony implements Kernel {
  latency: number; private v: Voice[]; private o = [new Float32Array(FULL), new Float32Array(FULL)]; private dl: F32[] = [new Float32Array(16384), new Float32Array(16384)]; private w = 0; private p: KP;
  constructor(sr: number, p: KP) { this.v = [0, 1, 2, 3].map(() => new Voice(sr)); this.latency = p.live ? 0 : this.v[0].latency; this.p = p; this.set(p); }
  set(p: KP) { this.p = p; this.v.forEach((v, i) => { v.step = STEPS[p['v' + i]] ?? NaN; v.key = p.key; v.scale = p.scale === 1 ? 'minor' : 'major'; v.size = 2 ** (p.formant / 12); }); }
  process(a: F32, b: F32, c: F32, d: F32, n: number) {
    const p = this.p, w = p.width / 100, pan = [-1, 1, -0.45, 0.45], [x, y] = this.o, M = 16383, on = this.v.filter(v => !Number.isNaN(v.step)).length || 1, lv = (p.level / 100) * 1.25 / on ** 0.5, dry = p.dry / 100; for (let i = 0; i < n; i++) { this.dl[0][(this.w + i) & M] = a[i]; this.dl[1][(this.w + i) & M] = b[i]; const k = (this.w + i - this.latency) & M; c[i] = this.dl[0][k] * dry; d[i] = this.dl[1][k] * dry; } this.w += n;
    this.v.forEach((v, j) => { if (Number.isNaN(v.step)) return; v.process(a, b, x, y, n); const t = ((pan[j] * w + 1) * Math.PI) / 4, L = Math.cos(t) * lv * 1.2, R = Math.sin(t) * lv * 1.2; for (let i = 0; i < n; i++) { const m = (x[i] + y[i]) * 0.5; c[i] += m * L; d[i] += m * R; } });
  }
}
export const MORE: Record<string, (sr: number, p: KP) => Kernel> = {
  opto: (s, p) => new Vintage(s, p, 'opto'), fet: (s, p) => new Vintage(s, p, 'fet'), fbk: (s, p) => new Vintage(s, p, 'fbk'), pedal: (s, p) => new Vintage(s, p, 'pedal'), multi: (s, p) => new MultiComp(s, p), shaper: (s, p) => new Shaper(s, p), squeal: (s, p) => new Squeal(s, p), envf: (s, p) => new EnvFilter(s, p), phaser6: (s, p) => new SweepPhaser(s, p), spreader: (s, p) => new Spreader(s, p), vverb: (s, p) => new Verb(s, p, false), shimmer: (s, p) => new Verb(s, p, true), gater: (s, p) => new Gater(s, p), harmony: (s, p) => new Harmony(s, p),
};
