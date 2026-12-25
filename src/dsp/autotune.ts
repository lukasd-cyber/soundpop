import { PsolaCore } from './psola.ts';
import { nearestNote } from './scales.ts';
export interface TuneParams {
  on: boolean; key: number; scale: string; strength: number; preset: string;
  retune: number; humanize: number; glide: number; flex: number; vibrato: number;
  keepFormant: boolean; formant: number; mix: number; range: string;
}
export const RANGES: Record<string, [number, number]> = { 'Auto': [75, 1100], 'Soprano': [170, 1250], 'Alto / Tenor': [105, 900], 'Baritone / Bass': [62, 500] };
export const TUNE_DEFAULT: TuneParams = { on: false, key: 0, scale: 'major', strength: 50, preset: 'Natural', retune: 60, humanize: 30, glide: 25, flex: 15, vibrato: 60, keepFormant: true, formant: 0, mix: 100, range: 'Auto' };
const P = (strength: number, retune: number, humanize: number, glide: number, flex: number, vibrato: number, x: Partial<TuneParams> = {}): Partial<TuneParams> => ({ strength, retune, humanize, glide, flex, vibrato, keepFormant: true, formant: 0, mix: 100, ...x });
export const TUNE_PRESETS: Record<string, Partial<TuneParams>> = {
  'Natural': P(40, 90, 55, 45, 30, 85), 'Soft Pop': P(55, 60, 40, 35, 18, 70), 'K-pop': P(72, 28, 20, 18, 6, 45), 'Modern Pop': P(80, 18, 12, 12, 3, 30), 'Rap': P(78, 14, 8, 10, 0, 15),
  'Hyperpop': P(100, 0, 0, 0, 0, 0, { formant: 2.5 }), 'Robotic': P(100, 0, 0, 0, 0, 0, { formant: -1 }), 'Hard Tune': P(100, 2, 0, 0, 0, 0), 'Extreme': P(100, 0, 0, 0, 0, 0, { keepFormant: false }),
};
/** Real-time pitch correction: detect, choose the scale note, glide towards it, resynthesise with PSOLA. */
export class AutoTuneKernel extends PsolaCore {
  private p: TuneParams = TUNE_DEFAULT; private corr = 0; private trend = 0; private tgt = 0; private note = -1; private held = 0; private gap = 99;
  /** last detected pitch and chosen target, for meters */
  seen = 0; aim = 0;
  constructor(sr: number, p: TuneParams) { const [a, b] = RANGES[p.range] ?? RANGES.Auto; super(sr, a, b); this.configure(p); }
  configure(p: TuneParams) { this.p = p; this.wet = p.mix / 100; this.dry = 1 - this.wet; }
  protected control(period: number, clarity: number) {
    const p = this.p, dt = 256 / this.sr, s = p.strength / 100, fs = 2 ** (p.formant / 12);
    if (!period || s <= 0) { this.gap++; if (this.gap > 10) { this.corr *= 0.8; this.note = -1; } this.seen = 0; this.ratio = s <= 0 ? 1 : 2 ** (this.corr / 12); this.formant = fs; return; }
    const m = 69 + 12 * Math.log2(this.sr / period / 440), fresh = this.gap > 10 || this.note < 0; this.gap = 0; this.seen = m;
    // slow pitch trend, used to leave vibrato alone
    if (fresh || Math.abs(m - this.trend) > 1.2) this.trend = m; else this.trend += (m - this.trend) * (1 - Math.exp(-dt / 0.11));
    // hysteresis stops the target flickering between two neighbours
    const cand = nearestNote(this.trend, p.key, p.scale);
    if (fresh || cand !== this.note) { if (fresh || Math.abs(cand - this.trend) + 0.12 < Math.abs(this.note - this.trend)) { this.note = cand; this.held = 0; } }
    this.held += dt; this.aim = this.note;
    const gl = p.glide / 1000; if (fresh || gl < 0.002) this.tgt = this.note; else this.tgt += (this.note - this.tgt) * (1 - Math.exp(-dt / gl));
    const vib = (p.vibrato / 100) * (1 - s * s * 0.5), ref = m + (this.trend - m) * vib;
    let want = this.tgt - ref; const fl = p.flex / 100; if (fl > 0) { const a = Math.abs(want); want *= a / (a + fl * 0.5 + 1e-6); }
    want *= 1 - (1 - s) ** 1.8;
    const hum = 1 + (p.humanize / 100) * Math.min(3, Math.max(0, this.held - 0.15) * 8);
    const tau = ((p.retune * (1 - 0.85 * s * s * s)) / 1000) * hum + (1 - s) ** 2 * 0.12;
    if (fresh) this.corr = tau < 0.01 ? want : want * 0.4; else this.corr += (want - this.corr) * (tau < 0.0015 ? 1 : 1 - Math.exp(-dt / tau));
    this.ratio = 2 ** (Math.max(-7, Math.min(7, this.corr)) / 12); this.formant = fs * (p.keepFormant ? 1 : this.ratio);
  }
}
