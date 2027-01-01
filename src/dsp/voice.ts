/** The formant shifter: changes how big a voice sounds separately from its note, reshapes throat and mouth, moves both in time, adds breath, drive and a second voice. */
import type { Kernel, KP, Transport } from './kernels.ts';
import { fftOf, hann } from './fft.ts';
import { LiveShift } from './more.ts';
import { PsolaCore } from './psola.ts';
type F32 = Float32Array;
const HOP = 256, db = (x: number) => 10 ** (x / 20), clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x), noteOf = (sr: number, period: number) => 69 + 12 * Math.log2(sr / period / 440);
/** Beats in one sweep, for each choice after Free. */
const SWEEP = [0, 16, 8, 4, 2, 1, 0.5, 0.25];
const rnd = (n: number) => { const x = Math.sin((n + 1) * 127.1) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };
export const wave = (shape: number, turns: number) => { const k = Math.floor(turns), u = turns - k; return shape === 0 ? Math.sin(2 * Math.PI * u) : shape === 1 ? 1 - 4 * Math.abs(((u + 0.25) % 1) - 0.5) : shape === 2 ? (u < 0.5 ? 1 : -1) : shape === 3 ? u * 2 - 1 : shape === 4 ? 1 - u * 2 : rnd(k); };
/** Picks the note to hold: the nearest semitone, kept until the voice clearly leaves it, or one fixed note. */
class Holder { private n = -1; pick(mode: number, fixed: number, m: number) { if (mode === 2) return fixed; if (this.n < 0 || Math.abs(m - this.n) > 0.62) this.n = Math.round(m); return this.n; } drop() { this.n = -1; } }

/** One singer: note, size and movement decided every 5 ms. */
class Singer extends PsolaCore {
  size = 0; cents = 0; private hold = new Holder(); private m5 = new Float32Array(5); private gap = 0;
  constructor(sr: number, private v: Formant) { super(sr, 70, 1100, 6); this.wet = 1; this.dry = 0; }
  protected control(h: number) {
    const p = this.v.p, sr = this.sr; let m = 0, c = 0; for (let i = -2; i <= 2; i++) { const P = h + i >= 0 ? this.hRaw[(h + i) & 255] : 0; if (P) this.m5[c++] = noteOf(sr, P); } const P = this.hRaw[h & 255];
    if (P && c) { const s = this.m5.subarray(0, c).sort(); m = s[c >> 1]; this.gap = 0; } else if (++this.gap > 12) this.hold.drop();
    const st = p.pitch + (p.mode && m ? this.hold.pick(p.mode, p.note, m) - m : 0) + this.cents / 100; this.ratio = 2 ** (clamp(st, -24, 24) / 12);
    this.formant = 2 ** (clamp(p.formant + (p.link ? p.pitch : 0) + this.size + this.v.move(h * HOP, m), -18, 18) / 12);
  }
}
class LiveSinger extends LiveShift {
  st = 0; cents = 0; note = 0; private hold = new Holder(); private gone2 = 0; constructor(sr: number, private v: Formant) { super(sr, { range: 'Auto' }); this.mix = 1; }
  protected hop() { super.hop(); const p = this.v.p, m = this.period ? noteOf(this.sr, this.period) : 0; if (m) { this.note = m; this.gone2 = 0; } else if (++this.gone2 > 12) { this.hold.drop(); this.note = 0; } this.st = clamp(p.pitch + (p.mode && m ? this.hold.pick(p.mode, p.note, m) - m : 0), -24, 24); this.ratio = 2 ** ((this.st + this.cents / 100) / 12); }
}
/** Redraws the outline of the spectrum, which is what the throat and mouth do to a voice, and can swap the hum for breath. */
class Mouth {
  private iL: F32; private iR: F32; private oL: F32; private oR: F32; private n = 0; private w: F32; private H: number; private re: F32; private im: F32; private a: F32; private b: F32; private S: F32; private seed = 7; private M: number;
  all = 0; throat = 0; mouth = 0; reso = 0; breath = 0; from = 100;
  constructor(readonly N: number, private sr: number) { const f = () => new Float32Array(N); this.H = N / 4; this.M = N * 2 - 1; this.iL = new Float32Array(N * 2); this.iR = new Float32Array(N * 2); this.oL = new Float32Array(N * 2); this.oR = new Float32Array(N * 2); this.re = f(); this.im = f(); this.a = f(); this.b = f(); this.w = hann(N); this.S = new Float32Array(N / 2 + 1); for (let k = 0; k <= N / 2; k++) { const u = clamp(Math.log2(Math.max(1, (k * sr) / N) / 650) / 1.35, 0, 1); this.S[k] = u * u * (3 - 2 * u); } }
  get idle() { return !this.throat && !this.mouth && !this.reso && !this.breath && Math.abs(this.all) < 0.01; }
  process(l: F32, r: F32, n: number) {
    const { M, H, oL, oR } = this; for (let i = 0; i < n; i++) { const k = this.n & M; this.iL[k] = l[i]; this.iR[k] = r[i]; l[i] = oL[k]; r[i] = oR[k]; oL[k] = oR[k] = 0; this.n++; if (this.n % H === 0) this.frame(); }
  }
  private gauss() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 1073741823.5 - 1; }
  private frame() {
    const { N, M, re, im, a, b, w } = this, at = this.n - N, h = N / 2; for (let i = 0; i < N; i++) { const k = (at + i) & M; re[i] = this.iL[k] * w[i]; im[i] = this.iR[k] * w[i]; }
    if (!this.idle) {
      const f = fftOf(N); f.forward(re, im); let e0 = 0; for (let k = 0; k <= h; k++) { const j = (N - k) & (N - 1), q = re[k] ** 2 + im[k] ** 2 + re[j] ** 2 + im[j] ** 2; e0 += q; a[k] = a[j] = 0.5 * Math.log(q + 1e-9); } b.fill(0);
      // the slow part of the log spectrum is the outline; the slowest part of that is its overall tilt
      f.forward(a, b); const q1 = Math.round(this.sr * 0.0019), q0 = Math.max(2, Math.round(this.sr * 0.0003)); for (let k = 0; k < N; k++) { const d = Math.min(k, N - k), x = a[k]; a[k] = d >= q1 ? 0 : x * (0.5 + 0.5 * Math.cos((Math.PI * d) / q1)) ** 0.5; b[k] = d >= q0 * 2 ? 0 : x * (0.5 + 0.5 * Math.cos((Math.PI * d) / (q0 * 2))); } this.both(a, b);
      const c = this.reso > 0 ? 1 + this.reso * 0.014 : 1 + this.reso * 0.0085, br = this.breath / 100, hz = this.sr / N; let e1 = 1e-12, en = 1e-12; const T = this.T ??= new Float32Array(h + 1), W = this.from0();
      for (let k = 0; k <= h; k++) { const x = W[k], i = x | 0, u = x - i, E = a[i] + (a[i + 1] - a[i]) * u, B = b[i] + (b[i + 1] - b[i]) * u, t = B + (E - B) * c, g = Math.exp(clamp(t - a[k], -4, 3.2)), j = (N - k) & (N - 1); T[k] = Math.exp(t); re[k] *= g; im[k] *= g; if (j !== k) { re[j] *= g; im[j] *= g; } e1 += re[k] ** 2 + im[k] ** 2 + re[j] ** 2 + im[j] ** 2; }
      const lv = clamp(Math.sqrt(e0 / e1), 0.1, 3), v = lv * Math.cos((br * Math.PI) / 2), z = Math.sin((br * Math.PI) / 2); for (let k = 0; k < N; k++) { re[k] *= v; im[k] *= v; }
      if (br) { // white noise in the shape of the same mouth, added equally to both sides
        for (let k = 1; k < h; k++) { a[k] = this.gauss() * T[k]; b[k] = this.gauss() * T[k]; en += 4 * (a[k] ** 2 + b[k] ** 2); } const g = z * Math.sqrt(e0 / en) * 1.7; for (let k = 1; k < h; k++) { const lo = (this.from / (k * hz)) ** 4, q = g / (1 + lo), x = a[k] * q, y = b[k] * q, j = N - k; re[k] += x - y; im[k] += x + y; re[j] += x + y; im[j] += x - y; } }
      f.inverse(re, im);
    }
    for (let i = 0; i < N; i++) { const k = (this.n + i) & M, g = w[i] / 1.5; this.oL[k] += re[i] * g; this.oR[k] += im[i] * g; }
  }
  private T?: F32; private W?: F32; private key = '';
  /** Where each point of the new outline is read from in the old one. */
  private from0() { const k = `${this.all.toFixed(2)}|${this.throat}|${this.mouth}`, W = this.W ??= new Float32Array(this.S.length); if (k !== this.key) { this.key = k; for (let i = 0; i < W.length; i++) W[i] = Math.min(W.length - 2, i * 2 ** (-(this.all + this.throat * (1 - this.S[i]) + this.mouth * this.S[i]) / 12)); } return W; }
  /** Both inputs are even and real, so one inverse transform gives both answers. */
  private both(x: F32, y: F32) { fftOf(this.N).inverse(x, y); }
}
const lncosh = (x: number) => { x = Math.abs(x); return x + Math.log1p(Math.exp(-2 * x)) - Math.LN2; };
export const FORMANT_ZERO = { formant: 0, pitch: 0, mode: 0, note: 48, link: 0, throat: 0, mouth: 0, reso: 0, breath: 0, bfrom: 100, wob: 0, sync: 0, rate: 1, shape: 0, loud: 0, follow: 0, spread: 0, tone: 0, drive: 0, mix: 100 };
export class Formant implements Kernel {
  latency: number; p: typeof FORMANT_ZERO = FORMANT_ZERO; private A?: Singer; private B?: Singer; private bn = 0; private live?: LiveSinger; private live2?: LiveSinger; private m: Mouth; private x = [new Float32Array(2048), new Float32Array(2048), new Float32Array(2048), new Float32Array(2048)]; private dl = [new Float32Array(16384), new Float32Array(16384)]; private w = 0;
  private lev = new Float32Array(256); private le = 0; private t0 = 0; private lp = [0, 0]; private d1 = [0, 0]; private mx = -1; private sp = 0; private t: Transport = { playing: false, ctx0: 0, pos0: 0, bpm: 120 }; private q: Transport[] = []; private on = 0;
  constructor(private sr: number, p: KP) { if (p.live) { this.live = new LiveSinger(sr, this); this.m = new Mouth(512, sr); this.latency = this.live.latency; } else { this.A = new Singer(sr, this); this.m = new Mouth(2048, sr); this.latency = this.A.latency + this.m.N; } this.set(p); }
  set(p: KP) { this.p = { ...FORMANT_ZERO, ...p }; const q = this.p, m = this.m; m.throat = q.throat; m.mouth = q.mouth; m.reso = q.reso; m.breath = q.breath; m.from = q.bfrom; if (q.spread && this.A && !this.B) { this.B = new Singer(this.sr, this); this.bn = 0; } if (q.spread && this.live && !this.live2) { this.live2 = new LiveSinger(this.sr, this); this.bn = 0; } }
  transport(t: Transport) { if (!t.playing) this.q = []; this.q.push(t); }
  /** How far the size is pushed by the wave, the loudness and the melody, for one moment of the input. */
  move(sample: number, m: number) {
    const p = this.p; let s = 0; if (p.wob) { const now = this.t0 + sample / this.sr, pos = this.t.playing ? this.t.pos0 + now - this.t.ctx0 : now; s += p.wob * wave(p.shape, p.sync ? (pos * this.t.bpm) / 60 / SWEEP[p.sync] : pos * p.rate); }
    if (p.loud) s += p.loud * clamp((this.lev[Math.floor(sample / HOP) & 255] + 34) / 24, 0, 1); if (p.follow && m) s += ((m - 57) * p.follow) / 100; return s;
  }
  process(a: F32, b: F32, c: F32, d: F32, n: number, t: number) {
    while (this.q.length && this.q[0].ctx0 <= t + n / this.sr) this.t = this.q.shift()!; this.t0 = t - this.w / this.sr; const p = this.p, [l, r, l2, r2] = this.x, [dl, dr] = this.dl, M = 16383, L = this.live ? 0 : this.latency;
    const ka = 1 - Math.exp(-1 / (0.012 * this.sr)), kr = 1 - Math.exp(-1 / (0.09 * this.sr)); for (let i = 0; i < n; i++) { const k = this.w + i; dl[k & M] = a[i]; dr[k & M] = b[i]; const e = (a[i] + b[i]) ** 2 * 0.25; this.le += (e - this.le) * (e > this.le ? ka : kr); if ((k & 255) === 128) this.lev[(k >> 8) & 255] = 10 * Math.log10(this.le * 2 + 1e-9); }
    if (this.live) {
      const v = this.live, v2 = this.live2; v.cents = -p.spread * 0.16; v.process(a, b, l, r, n); if (v2) { v2.cents = p.spread * 0.16; v2.process(a, b, l2, r2, n); this.bn += n; const want = p.spread && this.bn > 4096 ? 1 : 0; for (let i = 0; i < n; i++) { this.sp += (want - this.sp) * 0.001; r[i] += (r2[i] - r[i]) * this.sp; } } this.m.all = clamp(p.formant + (p.link ? 0 : -v.st) + this.move(this.w - HOP, v.note), -24, 24);
      // with nothing to reshape there is no reason to wait for the longer step
      const idle = this.m.idle; l2.set(l.subarray(0, n)); r2.set(r.subarray(0, n)); this.m.process(l2, r2, n); for (let i = 0; i < n; i++) { this.on += ((idle ? 0 : 1) - this.on) * 0.004; l[i] += (l2[i] - l[i]) * this.on; r[i] += (r2[i] - r[i]) * this.on; }
    } else {
      /* two takes of the same voice: a slightly bigger one on the left, a slightly smaller one on the right */ const s = p.spread / 100, B = this.B, A = this.A!; A.size = -0.9 * s; A.cents = -11 * s; A.process(a, b, l, r, n);
      if (B) { B.size = 0.9 * s; B.cents = 11 * s; B.process(a, b, l2, r2, n); this.bn += n; const want = this.bn > B.latency + 2048 ? s : 0; for (let i = 0; i < n; i++) { this.sp += (want - this.sp) * 0.001; r[i] += (r2[i] - r[i]) * this.sp; } if (!p.spread && this.sp < 1e-4) { this.B = undefined; this.sp = 0; } }
      this.m.process(l, r, n);
    }
    const dv = p.drive / 100, g = db(dv * 30), lift = this.live ? 1 : db(Math.max(0, -p.formant - 4) * 0.45 + Math.max(0, p.formant - 4) * 0.36), og = 0.2 / Math.tanh(0.2 * g), gl = db(-p.tone * (p.tone > 0 ? 0.04 : 0.015)), gh = db(p.tone * 0.09), kt = 1 - Math.exp((-2 * Math.PI * 950) / this.sr); if (this.mx < 0) this.mx = p.mix / 100;
    for (let i = 0; i < n; i++) {
      this.mx += (p.mix / 100 - this.mx) * 0.004; const k = (this.w + i - L) & M; for (let ch = 0; ch < 2; ch++) {
        let y = (ch ? r[i] : l[i]) * lift; this.lp[ch] += (y - this.lp[ch]) * kt; if (p.tone) y = this.lp[ch] * gl + (y - this.lp[ch]) * gh;
        const u = y * g, u1 = this.d1[ch]; this.d1[ch] = u; if (dv) { const q = u - u1; y = (Math.abs(q) < 1e-4 ? Math.tanh((u + u1) * 0.5) : (lncosh(u) - lncosh(u1)) / q) * og; }
        const o = (ch ? dr : dl)[k] * (1 - this.mx) + y * this.mx; if (ch) d[i] = o; else c[i] = o;
      }
    } this.w += n;
  }
}
