/** Every custom effect that runs inside the AudioWorklet. Kernels are plain classes, so they are unit-tested in Node and shared by playback and export. */
import { fftOf, hann } from './fft.ts';
import { AutoTuneKernel, type TuneParams } from './autotune.ts';
import { PsolaShift } from './psola.ts';
import { midiFreq } from './scales.ts';
import { LiveShift, LiveTune, MORE } from './more.ts';
import { Formant } from './voice.ts';
export type KP = Record<string, any>;
export interface Transport { playing: boolean; ctx0: number; pos0: number; bpm: number }
export interface Kernel {
  latency: number; set(p: KP): void;
  process(iL: Float32Array, iR: Float32Array, oL: Float32Array, oR: Float32Array, n: number, t: number): void;
  transport?(t: Transport): void; meter?(): number[] | null;
}
const db = (x: number) => 10 ** (x / 20), todb = (x: number) => 20 * Math.log10(Math.max(x, 1e-7));
const coef = (ms: number, sr: number) => (ms <= 0.01 ? 1 : 1 - Math.exp(-1 / ((ms / 1000) * sr)));
export class Biquad {
  b0 = 1; b1 = 0; b2 = 0; a1 = 0; a2 = 0; private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  constructor(private sr: number) {}
  type(t: string, f: number, q = 0.707, g = 0) {
    const w = (2 * Math.PI * Math.min(f, this.sr * 0.49)) / this.sr, c = Math.cos(w), s = Math.sin(w), al = s / (2 * q), A = 10 ** (g / 40); let b0, b1, b2, a0, a1, a2;
    if (t === 'lp') { b0 = b2 = (1 - c) / 2; b1 = 1 - c; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
    else if (t === 'hp') { b0 = b2 = (1 + c) / 2; b1 = -(1 + c); a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
    else if (t === 'bp') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
    else if (t === 'hs') { const k = 2 * Math.sqrt(A) * al; b0 = A * (A + 1 + (A - 1) * c + k); b1 = -2 * A * (A - 1 + (A + 1) * c); b2 = A * (A + 1 + (A - 1) * c - k); a0 = A + 1 - (A - 1) * c + k; a1 = 2 * (A - 1 - (A + 1) * c); a2 = A + 1 - (A - 1) * c - k; }
    else { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0; return this;
  }
  tick(x: number) { const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2; this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = Math.abs(y) < 1e-20 ? 0 : y; return y; }
}
class Tune implements Kernel {
  latency: number; private k: AutoTuneKernel;
  constructor(sr: number, p: KP) { this.k = new AutoTuneKernel(sr, p as TuneParams); this.latency = this.k.latency; }
  set(p: KP) { this.k.configure(p as TuneParams); }
  process(a: Float32Array, b: Float32Array, c: Float32Array, d: Float32Array, n: number) { this.k.process(a, b, c, d, n); }
  meter() { return [this.k.seen, this.k.aim]; }
}
class Shift implements Kernel {
  latency: number; private k: PsolaShift;
  constructor(sr: number, p: KP) { this.k = new PsolaShift(sr); this.latency = this.k.latency; this.set(p); }
  set(p: KP) { this.k.configure((p.semi || 0) + (p.cents || 0) / 100, p.formant || 0, p.keep !== 0, (p.mix ?? 100) / 100, p.poly === 1); }
  process(a: Float32Array, b: Float32Array, c: Float32Array, d: Float32Array, n: number) { this.k.process(a, b, c, d, n); }
}
class Comp implements Kernel {
  latency = 0; private env = 0; private gr = 0; private p: KP = {}; private hp: Biquad; private rms = 0;
  constructor(private sr: number, p: KP) { this.hp = new Biquad(sr); this.set(p); }
  set(p: KP) { this.p = p; this.hp.type('hp', Math.max(20, p.sc || 20)); }
  process(a: Float32Array, b: Float32Array, c: Float32Array, d: Float32Array, n: number) {
    const { thr = -20, ratio = 3, att = 10, rel = 120, knee = 6, gain = 0, mix = 100 } = this.p, at = coef(att, this.sr), rl = coef(rel, this.sr), mk = db(gain), w = mix / 100, rk = coef(5, this.sr), sl = 1 / ratio - 1;
    let mg = 0;
    for (let i = 0; i < n; i++) {
      const s = this.hp.tick((a[i] + b[i]) * 0.5), pk = Math.max(Math.abs(a[i]), Math.abs(b[i])) ; this.rms += (s * s - this.rms) * rk;
      const lv = todb(Math.max(Math.sqrt(this.rms) * 1.2, (this.p.sc || 0) > 40 ? Math.abs(s) : pk * 0.8)), o = lv - thr; let g = 0;
      if (o > knee / 2) g = o * sl; else if (o > -knee / 2 && knee > 0) g = (sl * (o + knee / 2) ** 2) / (2 * knee);
      this.env += (g - this.env) * (g < this.env ? at : rl); if (this.env < mg) mg = this.env;
      const G = db(this.env) * mk; c[i] = a[i] * (1 - w + G * w); d[i] = b[i] * (1 - w + G * w);
    }
    this.gr = mg;
  }
  meter() { return [this.gr]; }
}
class Limiter implements Kernel {
  latency: number; private bl: Float32Array; private br: Float32Array; private pk: Float32Array; private i = 0; private g = 1; private hold = 0; private p: KP = {}; private gr = 1; private L: number;
  constructor(private sr: number, p: KP) { this.L = Math.round(sr * (p.live ? 0.0004 : 0.004)); this.latency = this.L; this.bl = new Float32Array(this.L); this.br = new Float32Array(this.L); this.pk = new Float32Array(this.L).fill(1); this.p = p; }
  set(p: KP) { this.p = p; }
  private tgt = 1;
  process(a: Float32Array, b: Float32Array, c: Float32Array, d: Float32Array, n: number) {
    const drive = db(this.p.gain ?? 0), ceil = db(this.p.ceil ?? -1), rl = coef(this.p.rel ?? 80, this.sr), at = 1 - Math.exp(-5 / this.L); let mg = 1;
    for (let k = 0; k < n; k++) {
      const x = a[k] * drive, y = b[k] * drive, m = Math.max(Math.abs(x), Math.abs(y)), need = m > ceil ? ceil / m : 1, j = this.i;
      if (need <= this.tgt) { this.tgt = need; this.hold = this.L; } else if (this.hold > 0) this.hold--; else this.tgt += (1 - this.tgt) * rl;
      this.g += (this.tgt - this.g) * (this.tgt < this.g ? at : 1);
      let l = this.bl[j] * this.g, r = this.br[j] * this.g; this.bl[j] = x; this.br[j] = y; this.i = j + 1 === this.L ? 0 : j + 1;
      const q = Math.max(Math.abs(l), Math.abs(r)); if (q > ceil) { l *= ceil / q; r *= ceil / q; }
      c[k] = l; d[k] = r; if (this.g < mg) mg = this.g;
    }
    this.gr = mg;
  }
  meter() { return [todb(this.gr)]; }
}
class DeEss implements Kernel {
  latency = 0; private f: Biquad; private hl: Biquad; private hr: Biquad; private env = 0; private lv = 0; private p: KP = {}; private gr = 0;
  constructor(private sr: number, p: KP) { this.f = new Biquad(sr); this.hl = new Biquad(sr); this.hr = new Biquad(sr); this.set(p); }
  set(p: KP) { this.p = p; const f = p.freq ?? 6500; this.f.type('bp', f, 1.1); this.hl.type('hp', f * 0.72, 0.6); this.hr.type('hp', f * 0.72, 0.6); }
  process(a: Float32Array, b: Float32Array, c: Float32Array, d: Float32Array, n: number) {
    const thr = this.p.thr ?? -32, rng = this.p.range ?? 10, at = coef(0.8, this.sr), rl = coef(45, this.sr), lk = coef(3, this.sr); let mg = 0;
    for (let i = 0; i < n; i++) {
      const s = this.f.tick((a[i] + b[i]) * 0.5); this.lv += (s * s - this.lv) * lk; const o = todb(Math.sqrt(this.lv)) - thr, g = o > 0 ? -Math.min(rng, o * 0.8) : 0;
      this.env += (g - this.env) * (g < this.env ? at : rl); const k = db(this.env) - 1; if (this.env < mg) mg = this.env;
      c[i] = a[i] + this.hl.tick(a[i]) * k; d[i] = b[i] + this.hr.tick(b[i]) * k;
    }
    this.gr = mg;
  }
  meter() { return [this.gr]; }
}
class Gate implements Kernel {
  latency = 0; private g = 0; private lv = 0; private hold = 0; private open = false; private p: KP = {};
  constructor(private sr: number, p: KP) { this.p = p; }
  set(p: KP) { this.p = p; }
  process(a: Float32Array, b: Float32Array, c: Float32Array, d: Float32Array, n: number) {
    const { thr = -45, att = 2, hold = 80, rel = 160, range = -60 } = this.p, at = coef(att, this.sr), rl = coef(rel, this.sr), lk = coef(4, this.sr), fl = db(range);
    for (let i = 0; i < n; i++) {
      const s = (a[i] + b[i]) * 0.5; this.lv += (s * s - this.lv) * lk; const l = todb(Math.sqrt(this.lv));
      if (l > thr) { this.open = true; this.hold = (hold / 1000) * this.sr; } else if (l < thr - 4 && --this.hold < 0) this.open = false;
      const t = this.open ? 1 : fl; this.g += (t - this.g) * (t > this.g ? at : rl); c[i] = a[i] * this.g; d[i] = b[i] * this.g;
    }
  }
  meter() { return [todb(this.g)]; }
}
/** Spectral noise reduction. Learns the noise floor continuously with minimum statistics. */
class Denoise implements Kernel {
  latency = 1024; private N = 1024; private H = 256; private f = fftOf(1024); private w = hann(1024).map(Math.sqrt); private iL = new Float32Array(1024); private iR = new Float32Array(1024); private oL = new Float32Array(1024); private oR = new Float32Array(1024);
  private c = 0; private fl = new Float32Array(513).fill(1e-4); private sm = new Float32Array(513); private g = new Float32Array(513).fill(1); private p: KP; private warm = 0;
  constructor(private sr: number, p: KP) { this.p = p; }
  set(p: KP) { this.p = p; }
  process(a: Float32Array, b: Float32Array, c: Float32Array, d: Float32Array, n: number) {
    for (let i = 0; i < n; i++) {
      const j = this.N - this.H + this.c; this.iL[j] = a[i]; this.iR[j] = b[i]; c[i] = this.oL[this.c]; d[i] = this.oR[this.c];
      if (++this.c === this.H) { this.c = 0; this.frame(); }
    }
  }
  private frame() {
    const { N, H, w, f } = this, B = N / 2 + 1, amt = (this.p.amount ?? 60) / 100, sens = db(this.p.sens ?? 6), floor = db(-6 - 30 * amt);
    this.oL.copyWithin(0, H); this.oL.fill(0, N - H); this.oR.copyWithin(0, H); this.oR.fill(0, N - H);
    // both channels in one complex transform
    const re = new Float32Array(N), im = new Float32Array(N); for (let i = 0; i < N; i++) { re[i] = this.iL[i] * w[i]; im[i] = this.iR[i] * w[i]; }
    f.forward(re, im); let en = 0; for (let i = 0; i < N; i += 4) en += this.iL[i] ** 2 + this.iR[i] ** 2; const live = en > 1e-10; if (live) this.warm++; // digital silence says nothing about the room
    const up = 1 + 0.9 * (H / this.sr) * 3; let raw = new Float32Array(B);
    for (let k = 0; k < B; k++) {
      const q = (N - k) & (N - 1), m = Math.sqrt((re[k] ** 2 + im[k] ** 2 + re[q] ** 2 + im[q] ** 2) / 2); if (live) this.sm[k] += (m - this.sm[k]) * 0.3;
      if (!live) { /* keep the learned floor */ } else if (this.warm < 5) this.fl[k] = Math.max(this.sm[k], 1e-6); else this.fl[k] = this.sm[k] < this.fl[k] ? this.fl[k] * 0.7 + this.sm[k] * 0.3 : Math.min(this.fl[k] * up, this.sm[k]);
      const th = this.fl[k] * sens, r = th / Math.max(m, 1e-9); raw[k] = Math.max(floor, 1 - amt * Math.min(1, r * r));
    }
    for (let k = 0; k < B; k++) { const s = (raw[Math.max(0, k - 1)] + raw[k] * 2 + raw[Math.min(B - 1, k + 1)]) / 4; this.g[k] += (s - this.g[k]) * (s > this.g[k] ? 0.7 : 0.25); const g = this.g[k], q = (N - k) & (N - 1); re[k] *= g; im[k] *= g; if (q !== k) { re[q] *= g; im[q] *= g; } }
    f.inverse(re, im); for (let i = 0; i < N; i++) { this.oL[i] += re[i] * w[i] * 0.5; this.oR[i] += im[i] * w[i] * 0.5; }
    this.iL.copyWithin(0, H); this.iR.copyWithin(0, H);
  }
}
class Crush implements Kernel {
  latency = 0; private c = 0; private l = 0; private r = 0; private p: KP;
  constructor(private sr: number, p: KP) { this.p = p; }
  set(p: KP) { this.p = p; }
  process(a: Float32Array, b: Float32Array, c: Float32Array, d: Float32Array, n: number) {
    const q = 2 ** ((this.p.bits ?? 8) - 1), st = (this.p.rate ?? 11025) / this.sr, w = (this.p.mix ?? 100) / 100;
    for (let i = 0; i < n; i++) { this.c += st; if (this.c >= 1) { this.c -= Math.floor(this.c); this.l = Math.round(a[i] * q) / q; this.r = Math.round(b[i] * q) / q; } c[i] = a[i] * (1 - w) + this.l * w; d[i] = b[i] * (1 - w) + this.r * w; }
  }
}
/** 20-band channel vocoder with a built-in saw/noise carrier playing a chord. */
class Vocoder implements Kernel {
  latency = 0; private NB = 20; private m: Biquad[] = []; private c: Biquad[] = []; private e: Float32Array; private ph: number[] = []; private p: KP = {}; private hiss: Biquad;
  constructor(private sr: number, p: KP) { this.e = new Float32Array(this.NB); for (let i = 0; i < this.NB; i++) { const f = 110 * (9000 / 110) ** (i / (this.NB - 1)); for (const s of [this.m, this.c]) for (let k = 0; k < 2; k++) s.push(new Biquad(sr).type('bp', f, 5.5)); } this.hiss = new Biquad(sr).type('hp', 5500); this.set(p); }
  set(p: KP) { this.p = p; }
  process(a: Float32Array, b: Float32Array, c: Float32Array, d: Float32Array, n: number) {
    const root = 36 + (this.p.key ?? 0) + 12 * (this.p.oct ?? 1), CH = [[0, 12, 0.08], [0, 7, 12], [0, 4, 7, 12], [0, 3, 7, 12]][this.p.chord ?? 0], w = (this.p.mix ?? 100) / 100, at = coef(4, this.sr), rl = coef(this.p.rel ?? 40, this.sr), nz = (this.p.air ?? 30) / 100;
    const inc = CH.map(s => midiFreq(root + s) / this.sr);
    for (let i = 0; i < n; i++) {
      const x = (a[i] + b[i]) * 0.5; let car = 0; for (let k = 0; k < inc.length; k++) { let p = (this.ph[k] ?? k * 0.31) + inc[k]; if (p >= 1) p -= 1; this.ph[k] = p; car += p * 2 - 1; }
      const rnd = Math.random() * 2 - 1; car = car / Math.sqrt(inc.length) + rnd * 0.08; let y = 0;
      for (let k = 0; k < this.NB; k++) { const v = Math.abs(this.m[k * 2 + 1].tick(this.m[k * 2].tick(x))); this.e[k] += (v - this.e[k]) * (v > this.e[k] ? at : rl); y += this.c[k * 2 + 1].tick(this.c[k * 2].tick(car)) * this.e[k]; }
      y = y * 9 + this.hiss.tick(x) * nz; c[i] = a[i] * (1 - w) + y * w; d[i] = b[i] * (1 - w) + y * w;
    }
  }
}
/** Tempo-locked buffer effects: stutter, glitch, tape stop and reverse. */
class BeatFx implements Kernel {
  latency = 0; private bl: Float32Array; private br: Float32Array; private w = 0; private S: number; private t: Transport = { playing: false, ctx0: 0, pos0: 0, bpm: 120 }; private q: Transport[] = []; private p: KP; private rate = 1; private rp = 0; private cell = -1; private mode = 0; private seed = 1; private lastG = 1;
  constructor(private sr: number, p: KP, private kind: string) { this.S = Math.ceil(sr * 9); this.bl = new Float32Array(this.S); this.br = new Float32Array(this.S); this.p = p; }
  set(p: KP) { this.p = p; }
  transport(t: Transport) { if (!t.playing) this.q = []; this.q.push(t); }
  private rnd(n: number) { const x = Math.sin((n + 1) * 127.1 + (this.p.seed ?? 1) * 311.7) * 43758.5453; return x - Math.floor(x); }
  process(a: Float32Array, b: Float32Array, c: Float32Array, d: Float32Array, n: number, t: number) {
    while (this.q.length && this.q[0].ctx0 <= t + n / this.sr) this.t = this.q.shift()!;
    const { bl, br, S, sr } = this, bpm = this.t.bpm, bps = bpm / 60, mix = (this.p.mix ?? 100) / 100, K = this.kind;
    const divs = [0.125, 0.25, 0.5, 1, 2, 4], div = divs[this.p.div ?? 1], every = [1, 2, 4, 8, 16][this.p.every ?? 2];
    for (let i = 0; i < n; i++) {
      const w = this.w; bl[w] = a[i]; br[w] = b[i]; let l = a[i], r = b[i], g = 1;
      const beat = this.t.playing ? (this.t.pos0 + (t + i / sr - this.t.ctx0)) * bps : -1, back = (s: number) => { const x = ((w - s) % S + S) % S, k = Math.floor(x), f = x - k, q = k + 1 === S ? 0 : k + 1; l = bl[k] + (bl[q] - bl[k]) * f; r = br[k] + (br[q] - br[k]) * f; };
      if (beat >= 0) {
        if (K === 'stutter') {
          const inBar = beat % every, from = every - Math.min(every, [0.5, 1, 2, 4][this.p.len ?? 1]);
          if (inBar >= from) { const since = inBar - from, u = since % div, reps = Math.floor(since / div); if (reps > 0) back(((reps * div) / bps) * sr); g = this.gate(u, div, bps) * (1 - ((this.p.fade ?? 0) / 100) * (since / (every - from))); }
        } else if (K === 'glitch') {
          const ci = Math.floor(beat / div), u = beat - ci * div, hit = this.rnd(ci) < (this.p.amount ?? 35) / 100, md = Math.floor(this.rnd(ci + 0.5) * 4);
          if (hit) { const L = (div / bps) * sr, x = (u / bps) * sr; if (md === 0) { const q = L / 4; back(Math.floor(x / q) * q); } else if (md === 1) back(2 * x); else if (md === 2) back(L); else if (Math.floor((u / div) * 8) % 2) g = 0; g *= this.gate(u, div, bps); }
        } else if (K === 'tapestop') {
          const len = [0.5, 1, 2, 4][this.p.len ?? 1], inC = beat % every, from = every - len;
          if (inC >= from) { const u = (inC - from) / len, T = (len / bps) * sr, played = T * (u - (u * u) / 2); back(u * T - played); g = u > 0.9 ? (1 - u) * 10 : 1; }
        } else { // reverse
          const ci = Math.floor(beat / div), u = beat - ci * div, on = (this.p.pat ?? 0) === 0 || ci % 2 === 1; if (on) { back(2 * (u / bps) * sr); g = this.gate(u, div, bps); }
        }
      }
      this.lastG += (g - this.lastG) * 0.02; c[i] = a[i] * (1 - mix) + l * this.lastG * mix; d[i] = b[i] * (1 - mix) + r * this.lastG * mix;
      this.w = w + 1 === S ? 0 : w + 1;
    }
  }
  private gate(u: number, div: number, bps: number) { const e = 0.004 * bps; return Math.min(1, u / e, (div - u) / e); }
}
/** Captures input for recording. */
/** Noise reduction needs to hear ahead, so it steps aside while you listen to yourself. */
class Thru implements Kernel { latency = 0; set() { /* no controls */ } process(a: Float32Array, b: Float32Array, c: Float32Array, d: Float32Array) { c.set(a); d.set(b); } }
export const KERNELS: Record<string, (sr: number, p: KP) => Kernel> = {
  ...MORE, tune: (s, p) => (p.live ? new LiveTune(s, p) : new Tune(s, p)), shift: (s, p) => (p.live ? new LiveShift(s, p) : new Shift(s, p)), comp: (s, p) => new Comp(s, p), limit: (s, p) => new Limiter(s, p), deess: (s, p) => new DeEss(s, p), gate: (s, p) => new Gate(s, p),
  denoise: (s, p) => (p.live ? new Thru() : new Denoise(s, p)), crush: (s, p) => new Crush(s, p), formant: (s, p) => new Formant(s, p), vocoder: (s, p) => new Vocoder(s, p),
  stutter: (s, p) => new BeatFx(s, p, 'stutter'), glitch: (s, p) => new BeatFx(s, p, 'glitch'), tapestop: (s, p) => new BeatFx(s, p, 'tapestop'), reverse: (s, p) => new BeatFx(s, p, 'reverse'),
};
/** Latency must be known on the main thread before the node exists. */
export function kernelLatency(kind: string, sr: number, p: KP): number { return kind === 'tune' || kind === 'shift' || kind === 'limit' || kind === 'denoise' || kind === 'harmony' || kind === 'formant' ? KERNELS[kind](sr, p).latency : 0; }
