import { PsolaCore } from './psola.ts';
import { nearestNote } from './scales.ts';
export interface TuneParams {
  on: boolean; key: number; scale: string; strength: number; preset: string;
  retune: number; humanize: number; glide: number; flex: number; vibrato: number;
  keepFormant: boolean; formant: number; mix: number; range: string;
  /** set by the mixer while the singer is hearing themselves; never saved */ live?: boolean;
}
export const RANGES: Record<string, [number, number]> = { 'Auto': [75, 1100], 'Soprano': [170, 1250], 'Alto / Tenor': [105, 900], 'Baritone / Bass': [62, 500] };
export const TUNE_DEFAULT: TuneParams = { on: false, key: 0, scale: 'major', strength: 45, preset: 'Natural', retune: 80, humanize: 50, glide: 45, flex: 10, vibrato: 100, keepFormant: true, formant: 0, mix: 100, range: 'Auto' };
const P = (strength: number, retune: number, humanize: number, glide: number, flex: number, vibrato: number, x: Partial<TuneParams> = {}): Partial<TuneParams> => ({ strength, retune, humanize, glide, flex, vibrato, keepFormant: true, formant: 0, mix: 100, ...x });
export const TUNE_PRESETS: Record<string, Partial<TuneParams>> = {
  'Natural': P(45, 80, 50, 45, 10, 100), 'Soft Pop': P(58, 50, 40, 35, 6, 90), 'K-pop': P(74, 24, 20, 18, 2, 60), 'Modern Pop': P(82, 14, 12, 12, 0, 40), 'Rap': P(80, 10, 8, 8, 0, 25),
  'Hyperpop': P(100, 0, 0, 0, 0, 0, { formant: 2.5 }), 'Robotic': P(100, 0, 0, 0, 0, 0, { formant: -1 }), 'Hard Tune': P(100, 2, 0, 0, 0, 0), 'Extreme': P(100, 0, 0, 0, 0, 0, { keepFormant: false }),
};
/** Hops of future pitch used on playback and export (about 95 ms). Live monitoring uses almost none, to keep the delay down. */
const AHEAD = 18, LIVE = 2, SPAN = 18, MED = new Float32Array(5);
/**
 * Pitch correction that moves the centre of each sung note and leaves the singer's own movement on top of it.
 * The centre is averaged over about one vibrato cycle either side, so scoops, vibrato and wobble do not drag the target around.
 */
export class AutoTuneKernel extends PsolaCore {
  private p: TuneParams = TUNE_DEFAULT; private corr = 0; private c1 = 0; private note = -1; private held = 0; private gap = 99; private hM = new Float32Array(256); private filled = -1;
  /** last detected pitch and chosen target, for meters */
  seen = 0; aim = 0;
  constructor(sr: number, p: TuneParams) { const [a, b] = RANGES[p.range] ?? RANGES.Auto; super(sr, a, b, p.live ? LIVE : AHEAD); this.configure(p); }
  configure(p: TuneParams) { this.p = p; this.wet = p.mix / 100; this.dry = 1 - this.wet; }
  /** Detected note at hop h with single-hop glitches removed. */
  private at(h: number) { if (h < 0 || !this.hM[h & 255]) return 0; let n = 0; for (let i = -2; i <= 2; i++) { const q = h + i; if (q < 0 || q > this.filled) continue; const v = this.hM[q & 255]; if (v) MED[n++] = v; } if (n < 3) return this.hM[h & 255]; const m = MED.subarray(0, n).sort(); return m[n >> 1]; }
  protected control(h: number) {
    const p = this.p, dt = 256 / this.sr, s = p.strength / 100, fs = 2 ** (p.formant / 12);
    for (let q = Math.max(0, h); q <= h + this.look; q++) { const P = this.hRaw[q & 255]; this.hM[q & 255] = P ? 69 + 12 * Math.log2(this.sr / P / 440) : 0; } this.filled = h + this.look;
    const m = this.at(h);
    if (!m || s <= 0) { this.gap++; if (this.gap > 8) this.note = -1; this.seen = 0; this.ratio = s <= 0 ? 1 : 2 ** (this.corr / 12); this.formant = fs; return; }
    const fresh = this.gap > 8 || this.note < 0; this.gap = 0; this.seen = m;
    // note centre and slope, from the connected stretch of singing around this moment
    let sw = 1, sc = m, sx = 0, sxx = 0, sxy = 0; for (const dir of [-1, 1]) { let prev = m, miss = 0; for (let i = 1; i <= SPAN; i++) { const q = h + dir * i; if (q < 0 || q > this.filled) break; const v = this.at(q); if (!v) { if (++miss > 2) break; continue; } if (Math.abs(v - prev) > 0.8) break; prev = v; const w = 0.5 + 0.5 * Math.cos((Math.PI * i) / (SPAN + 1)), x = dir * i; sw += w; sc += w * v; sx += w * x; sxx += w * x * x; sxy += w * x * v; } }
    const mean = sc / sw, mx = sx / sw, den = sxx - sw * mx * mx, slope = den > 1 ? (sxy - sx * mean) / den : 0, c = mean - slope * mx, speed = Math.abs(slope) / dt;
    // hysteresis stops the target flickering between two neighbours
    const cand = nearestNote(c, p.key, p.scale); if (fresh || (cand !== this.note && Math.abs(cand - c) + 0.14 * (1 - s * 0.6) < Math.abs(this.note - c))) { this.note = cand; this.held = 0; }
    this.held += dt; this.aim = this.note; 
    // slides and falls are left alone in proportion to how fast they move, unless the setting is hard
    const steady = 1 / (1 + (speed / 9) ** 2), amount = (1 - (1 - s) ** 2.2) * (1 - (1 - steady) * (1 - s * s)), keep = (p.vibrato / 100) * (1 - 0.9 * s ** 4);
    let off = this.note - c; const fl = p.flex / 100; if (fl > 0) { const a = Math.abs(off); off *= a / (a + fl * 0.5 + 1e-6); }
    const want = off * amount - (m - c) * (1 - keep) * (1 - (1 - s) ** 1.5), hum = 1 + (p.humanize / 100) * Math.min(3, Math.max(0, this.held - 0.15) * 8), tau = Math.max(((p.retune * (1 - 0.85 * s * s * s)) / 1000) * hum, (p.glide / 1000) * Math.exp(-this.held / 0.12)); // note glide eases the change of correction, never the melody itself
    // scale notes are never more than a semitone away, so anything larger is a mistake, except when flattening wide vibrato on hard settings
    const lim = 1.15 + 1.9 * s ** 3; if (fresh) this.corr = this.c1 = want; else { const g = tau < 0.0015 ? 1 : 1 - Math.exp((-dt / tau) * 2); this.c1 += (want - this.c1) * g; this.corr += (this.c1 - this.corr) * g; }
    this.ratio = 2 ** (Math.max(-lim, Math.min(lim, this.corr)) / 12); this.formant = fs * (p.keepFormant ? 1 : this.ratio);
  }
}
