/**
 * Streaming TD-PSOLA. Pitch-synchronous grains are taken from the input ring and re-spaced
 * to change pitch. Because each grain keeps its own spectrum, formants stay put unless asked to move.
 */
import { PitchDetector } from './pitch.ts';
const SIZE = 1 << 15, MASK = SIZE - 1, HOP = 256, HN = 256, HMASK = HN - 1;
const HANN = (() => { const n = 4096, w = new Float32Array(n + 2); for (let i = 0; i <= n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); return w; })();

export abstract class PsolaCore {
  latency: number; protected det: PitchDetector; protected maxP: number;
  private inL = new Float32Array(SIZE); private inR = new Float32Array(SIZE); private mono = new Float32Array(SIZE); private lp = new Float32Array(SIZE);
  private oL = new Float32Array(SIZE); private oR = new Float32Array(SIZE); private oW = new Float32Array(SIZE);
  private n = 0; private nextHop = HOP; private lp1 = 0; private lp2 = 0;
  protected hP = new Float32Array(HN); protected hRatio = new Float32Array(HN).fill(1); protected hForm = new Float32Array(HN).fill(1); private hV = new Uint8Array(HN);
  private mark = 0; private marks = new Float64Array(512); private mw = 0; private synth = 0; private stereo = false; private lastP = 0;
  protected unvoicedShift = false; dry = 0; wet = 1;
  constructor(protected sr: number, fmin: number, fmax = 1100) {
    this.det = new PitchDetector(sr, fmin, fmax); this.maxP = Math.ceil(sr / fmin);
    this.latency = Math.ceil(this.maxP * 2.6 + this.det.win / 2 + HOP);
    this.mark = 0; this.synth = 0;
  }
  /** Called once per analysis hop; returns [pitch ratio, formant ratio]. */
  protected abstract control(period: number, clarity: number, hop: number): void;
  protected ratio = 1; protected formant = 1;
  process(iL: Float32Array, iR: Float32Array, outL: Float32Array, outR: Float32Array, len: number) {
    if (iR !== iL) this.stereo = true;
    for (let i = 0; i < len; i++) {
      const p = this.n & MASK, l = iL[i], r = iR[i], m = (l + r) * 0.5;
      this.inL[p] = l; this.inR[p] = r; this.mono[p] = m;
      this.lp1 += 0.18 * (m - this.lp1); this.lp2 += 0.18 * (this.lp1 - this.lp2); this.lp[p] = this.lp2;
      this.n++;
      if (this.n >= this.nextHop) { this.hop(); this.nextHop += HOP; }
      const q = this.n - 1 - this.latency;
      if (q < 0) { outL[i] = outR[i] = 0; continue; }
      const o = q & MASK, w = this.oW[o], g = w > 0.001 ? 1 / Math.max(w, 0.7) : 0;
      const wl = this.oL[o] * g, wr = this.stereo ? this.oR[o] * g : wl;
      outL[i] = wl * this.wet + this.inL[o] * this.dry; outR[i] = wr * this.wet + this.inR[o] * this.dry;
      this.oL[o] = this.oR[o] = this.oW[o] = 0;
    }
  }
  private hop() {
    // the detector window is centred on the hop it describes
    const c = this.n - (this.det.win >> 1) - 1; if (c < 0) return;
    const h = Math.floor(c / HOP), k = h & HMASK;
    const s = this.n - this.det.win - 1; let P = 0, cl = 0;
    if (s >= 0) { const r = this.det.detect(this.mono, s, MASK); P = r.period; cl = r.clarity;
      if (P && this.lastP) { const q = P / this.lastP; if (q > 1.85 && q < 2.15 && cl < 0.93) P /= 2; else if (q > 0.46 && q < 0.54 && cl < 0.9) P *= 2; }
      this.lastP = P; }
    this.control(P, cl, h);
    this.hP[k] = P || this.sr * (this.unvoicedShift ? 0.012 : 0.005); this.hV[k] = P ? 1 : 0; this.hRatio[k] = P || this.unvoicedShift ? this.ratio : 1; this.hForm[k] = this.formant;
    const kN = (h + 1) & HMASK; this.hP[kN] = this.hP[k]; this.hV[kN] = this.hV[k]; this.hRatio[kN] = this.hRatio[k]; this.hForm[kN] = this.hForm[k];
    this.advance(c);
  }
  private advance(c: number) {
    // 1. analysis marks up to the described position, snapped to the local waveform peak
    while (true) {
      const k = Math.floor(this.mark / HOP) & HMASK, P = this.hP[k] || this.sr * 0.005; let m = this.mark + P; if (m + P * 0.25 > c) break;
      if (this.hV[k]) { const r = Math.floor(P * 0.18), b = Math.round(m); let bi = b, bv = -Infinity; for (let j = -r; j <= r; j++) { const v = this.lp[(b + j) & MASK] - Math.abs(j) * 1e-6; if (v > bv) { bv = v; bi = b + j; } } m = bi; }
      this.mark = m; this.marks[this.mw++ & 511] = m;
    }
    // 2. synthesis marks
    if (!this.mw) return;
    while (true) {
      const k = Math.floor(this.synth / HOP) & HMASK, P = this.hP[k] || this.sr * 0.005, ratio = this.hRatio[k], voiced = this.hV[k] || this.unvoicedShift;
      if (this.synth + P * 0.6 > this.mark) break;
      let best = this.marks[(this.mw - 1) & 511], bd = Math.abs(best - this.synth);
      for (let j = this.mw - 2; j >= 0 && j > this.mw - 510; j--) { const d = Math.abs(this.marks[j & 511] - this.synth); if (d > bd) break; bd = d; best = this.marks[j & 511]; }
      this.grain(best, this.synth, P, voiced ? this.hForm[k] : 1);
      this.synth += voiced ? P / ratio : P;
    }
  }
  private grain(src: number, dst: number, P: number, f: number) {
    const half = Math.min(P, this.maxP * 1.1), a = Math.ceil(dst - half), b = Math.floor(dst + half), floor = Math.max(0, this.n - 1 - this.latency), inv = 2048 / half, S = this.stereo;
    for (let i = Math.max(a, floor); i <= b; i++) {
      const t = i - dst, w = HANN[((t + half) * inv) | 0], x = src + t * f, xi = Math.floor(x), fr = x - xi, p = i & MASK;
      // 4-point Hermite interpolation keeps the top end clean
      const y0 = this.inL[(xi - 1) & MASK], y1 = this.inL[xi & MASK], y2 = this.inL[(xi + 1) & MASK], y3 = this.inL[(xi + 2) & MASK];
      this.oL[p] += w * herm(y0, y1, y2, y3, fr); this.oW[p] += w;
      if (S) this.oR[p] += w * herm(this.inR[(xi - 1) & MASK], this.inR[xi & MASK], this.inR[(xi + 1) & MASK], this.inR[(xi + 2) & MASK], fr);
    }
  }
}
const herm = (a: number, b: number, c: number, d: number, t: number) => { const c1 = 0.5 * (c - a), c2 = a - 2.5 * b + 2 * c - 0.5 * d, c3 = 0.5 * (d - a) + 1.5 * (b - c); return ((c3 * t + c2) * t + c1) * t + b; };

/** Constant shift, used by the Pitch Shifter and Formant Shifter effects. */
export class PsolaShift extends PsolaCore {
  constructor(sr: number, fmin = 70) { super(sr, fmin); }
  configure(semi: number, formantSemi: number, keepFormant: boolean, mix: number, shiftUnvoiced = false) {
    this.ratio = 2 ** (semi / 12); this.formant = 2 ** (formantSemi / 12) * (keepFormant ? 1 : this.ratio); this.wet = mix; this.dry = 1 - mix; this.unvoicedShift = shiftUnvoiced;
  }
  protected control() {}
}
/** Offline shift driven by a ratio curve sampled every 256 samples. */
class PsolaCurve extends PsolaCore {
  constructor(sr: number, private curve: Float32Array) { super(sr, 70); }
  protected control(_p: number, _c: number, h: number) { this.ratio = this.curve[Math.min(this.curve.length - 1, Math.max(0, h))] || 1; }
}
export function renderRatioCurve(ch: Float32Array[], sr: number, curve: Float32Array): Float32Array[] {
  const core = new PsolaCurve(sr, curve), n = ch[0].length, L = core.latency, B = 1024, st = ch.length > 1;
  const out = ch.map(() => new Float32Array(n)), a = new Float32Array(B), b = st ? new Float32Array(B) : a, oa = new Float32Array(B), ob = new Float32Array(B);
  for (let i = 0; i < n + L; i += B) {
    a.fill(0); a.set(ch[0].subarray(Math.min(i, n), Math.min(n, i + B))); if (st) { b.fill(0); b.set(ch[1].subarray(Math.min(i, n), Math.min(n, i + B))); }
    core.process(a, b, oa, ob, B);
    for (let k = 0; k < B; k++) { const q = i + k - L; if (q >= 0 && q < n) { out[0][q] = oa[k]; if (st) out[1][q] = ob[k]; } }
  }
  return out;
}
