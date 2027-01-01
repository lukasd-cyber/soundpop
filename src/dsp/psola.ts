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
  /** Per-hop history. hRaw is the detected period, 0 where unvoiced. */
  protected hRaw = new Float32Array(HN); private hP = new Float32Array(HN); private hRatio = new Float32Array(HN).fill(1); private hForm = new Float32Array(HN).fill(1); private hV = new Uint8Array(HN);
  private mark = 0; private wasV = false; private marks = new Float64Array(512); private mw = 0; private synth = 0; private stereo = false; private lastP = 0;
  private edge = 0; private edgeX = 48;
  protected unvoicedShift = false; dry = 0; wet = 1;
  /** `look` is how many hops of future pitch control() may read. More gives steadier note decisions and more delay. */
  constructor(protected sr: number, fmin: number, fmax = 1100, protected look = 0) {
    this.det = new PitchDetector(sr, fmin, fmax); this.maxP = Math.ceil(sr / fmin);
    this.latency = Math.ceil(this.maxP * 2.6 + this.det.win / 2 + HOP) + look * HOP;
  }
  /** Sets this.ratio and this.formant for hop h. */
  protected abstract control(h: number): void;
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
    const hd = Math.floor(c / HOP), s = this.n - this.det.win - 1; let P = 0;
    if (s >= 0) { const r = this.det.detect(this.mono, s, MASK), cl = r.clarity; P = r.period;
      if (P && this.lastP) { const q = P / this.lastP; if (q > 1.85 && q < 2.15 && cl < 0.93) P /= 2; else if (q > 0.46 && q < 0.54 && cl < 0.9) P *= 2; }
      this.lastP = P; }
    this.hRaw[hd & HMASK] = P; const h = hd - this.look; if (h < 0) return; const k = h & HMASK; if (this.look > 4) this.unfold(h); P = this.hRaw[k]; if (P) this.ref = this.ref ? this.ref + (P - this.ref) * 0.35 : P; else if (++this.off > 12) this.ref = 0; if (P) this.off = 0;
    this.control(h);
    this.hP[k] = P || this.sr * (this.unvoicedShift ? 0.012 : 0.005); this.hV[k] = P ? 1 : 0; this.hRatio[k] = P || this.unvoicedShift ? this.ratio : 1; this.hForm[k] = this.formant;
    const kN = (h + 1) & HMASK; this.hP[kN] = this.hP[k]; this.hV[kN] = this.hV[k]; this.hRatio[kN] = this.hRatio[k]; this.hForm[kN] = this.hForm[k];
    this.advance(c - this.look * HOP);
  }
  private ref = 0; private off = 0;
  /** Undo brief octave slips: if the pitch jumps an octave and is back within the look-ahead, it was a detection error. */
  private unfold(h: number) {
    const P = this.hRaw[h & HMASK]; if (!P || !this.ref) return; const q = P / this.ref, f = q > 1.8 && q < 2.2 ? 0.5 : q > 0.45 && q < 0.55 ? 2 : 0; if (!f) return;
    for (let i = 1; i <= this.look; i++) { const n = this.hRaw[(h + i) & HMASK]; if (!n || Math.abs(n / this.ref - 1) < 0.12) { for (let j = 0; j < i; j++) this.hRaw[(h + j) & HMASK] *= f; return; } }
  }
  /** Place the next analysis mark by matching the waveform around the last one, so every mark sits at the same point of the cycle. */
  private place(m: number, P: number): number {
    const lp = this.lp, b = Math.round(m + P), a0 = Math.round(m);
    if (!this.wasV) { const r = Math.floor(P * 0.5); let bi = b, bv = -Infinity; for (let j = -r; j <= r; j++) { const v = lp[(b + j) & MASK]; if (v > bv) { bv = v; bi = b + j; } } return bi; }
    const r = Math.ceil(P * 0.11) + 1, half = Math.floor(P * 0.5); let bi = b, bv = -Infinity, pk = 1e-6; for (let i = -half; i <= half; i += 3) pk = Math.max(pk, Math.abs(lp[(a0 + i) & MASK]));
    for (let j = -r; j <= r; j++) { let x = 0, e = 1e-9, f = 1e-9; for (let i = -half; i <= half; i += 3) { const u = lp[(a0 + i) & MASK], v = lp[(b + j + i) & MASK]; x += u * v; e += v * v; f += u * u; } const v = x / Math.sqrt(e * f) + (0.06 * lp[(b + j) & MASK]) / pk - Math.abs(j) * 1e-5; if (v > bv) { bv = v; bi = b + j; } }
    return bi;
  }
  private advance(c: number) {
    while (true) {
      const k = Math.floor(this.mark / HOP) & HMASK, P = this.hP[k] || this.sr * 0.005, v = !!this.hV[k]; let m = this.mark + P; if (m + P * 0.55 > c) break;
      if (v) m = this.place(this.mark, P); this.wasV = v; this.mark = m; this.marks[this.mw++ & 511] = m;
    }
    if (!this.mw) return;
    while (true) {
      const k = Math.floor(this.synth / HOP) & HMASK, P = this.hP[k] || this.sr * 0.005, ratio = this.hRatio[k], voiced = this.hV[k] || this.unvoicedShift, f = voiced ? this.hForm[k] : 1;
      if (this.synth + P * 0.6 > this.mark) break;
      let at = this.mw - 1, best = this.marks[at & 511], bd = Math.abs(best - this.synth);
      for (let j = this.mw - 2; j >= 0 && j > this.mw - 510; j--) { const d = Math.abs(this.marks[j & 511] - this.synth); if (d > bd) break; bd = d; at = j; best = this.marks[j & 511]; }
      // with the note left alone, drift back onto the singer's own pulses, so the result lines up with the original when the two are mixed
      if (ratio === 1) { const d = best - this.synth, lim = P * 0.01; this.synth += d > lim ? lim : d < -lim ? -lim : d; }
      // follow the singer's own cycle lengths, so with no correction the output is the input, sample for sample
      const own = at < this.mw - 1 ? this.marks[(at + 1) & 511] - best : P, step = (own > P * 0.7 && own < P * 1.4 ? own : P) / (voiced ? ratio : 1);
      if (this.unvoicedShift || ratio < 0.8 || ratio > 1.26 || f < 0.8 || f > 1.26) { this.grain(best, this.synth, P, f); this.edge = this.synth + step * 0.62; this.edgeX = P * 0.3; }
      else this.splice(best, this.synth, step, Math.min(P, step) * (P < 160 ? 0.55 : 0.3), f);
      this.synth += step;
    }
  }
  /** Corrections of a few semitones copy each cycle untouched and join them in the quiet stretch before the next pulse. Overlapping whole cycles instead would smear the upper mids. */
  private splice(src: number, dst: number, step: number, x: number, f: number) {
    const L = this.edge, xl = this.edgeX, R = dst + step * 0.62, a = Math.max(Math.ceil(L - xl / 2), 0, this.n - 1 - this.latency), b = Math.floor(R + x / 2), S = this.stereo, off = Math.round(src - dst), { inL, inR, oL, oR, oW } = this, whole = Math.abs(f - 1) < 0.003;
    for (let i = a; i <= b; i++) {
      let w = 1; const u = (i - L) / xl + 0.5, v = (R - i) / x + 0.5; if (u < 1) w = u <= 0 ? 0 : HANN[(u * 2048) | 0]; if (v < 1) w *= v <= 0 ? 0 : HANN[(v * 2048) | 0]; if (!w) continue; const p = i & MASK; oW[p] += w;
      if (whole) { const q = (i + off) & MASK; oL[p] += w * inL[q]; if (S) oR[p] += w * inR[q]; }
      else { const q = src + (i - dst) * f, xi = Math.floor(q), fr = q - xi; oL[p] += w * herm(inL[(xi - 1) & MASK], inL[xi & MASK], inL[(xi + 1) & MASK], inL[(xi + 2) & MASK], fr); if (S) oR[p] += w * herm(inR[(xi - 1) & MASK], inR[xi & MASK], inR[(xi + 1) & MASK], inR[(xi + 2) & MASK], fr); }
    }
    this.edge = R; this.edgeX = x;
  }
  private grain(src: number, dst: number, P: number, f: number) {
    // a grain always holds one cycle either side of its pulse: resized with the voice, or a smaller voice would hold two cycles and jump an octave
    const half = Math.min(P, this.maxP * 1.1) / f, a = Math.ceil(dst - half), b = Math.floor(dst + half), floor = Math.max(0, this.n - 1 - this.latency), inv = 2048 / half, S = this.stereo;
    for (let i = Math.max(a, floor); i <= b; i++) {
      const t = i - dst, w = HANN[((t + half) * inv) | 0], x = src + t * f, xi = Math.floor(x), fr = x - xi, p = i & MASK;
      // 4-point Hermite interpolation keeps the top end clean
      this.oL[p] += w * herm(this.inL[(xi - 1) & MASK], this.inL[xi & MASK], this.inL[(xi + 1) & MASK], this.inL[(xi + 2) & MASK], fr); this.oW[p] += w;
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
  protected control(h: number) { this.ratio = this.curve[Math.min(this.curve.length - 1, Math.max(0, h))] || 1; }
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
