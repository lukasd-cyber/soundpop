/** Monophonic pitch detection: YIN on a decimated signal, refined at full rate. */
export interface PitchHit { period: number; clarity: number }
export class PitchDetector {
  private dec = 4; private d: Float32Array; private cmnd: Float32Array; private x: Float32Array;
  readonly win: number; private minLag: number; private maxLag: number; private W: number;
  constructor(readonly sr: number, fmin = 70, fmax = 1100) {
    this.dec = Math.max(1, Math.round(sr / 12000));
    const s = sr / this.dec;
    this.maxLag = Math.ceil(s / fmin) + 2; this.minLag = Math.max(2, Math.floor(s / fmax));
    this.W = Math.max(Math.ceil(this.maxLag * 1.15), 96);
    this.win = (this.W + this.maxLag + 2) * this.dec;
    this.x = new Float32Array(this.W + this.maxLag + 2); this.d = new Float32Array(this.maxLag + 2); this.cmnd = new Float32Array(this.maxLag + 2);
  }
  /** `get(i)` returns the sample i samples from the start of the window (length `win`). */
  detect(buf: Float32Array, start: number, mask = 0x7fffffff): PitchHit {
    const { x, d, cmnd, dec, maxLag, minLag, W } = this; let e = 0;
    for (let i = 0; i < x.length; i++) { let s = 0; const b = start + i * dec; for (let k = 0; k < dec; k++) s += buf[(b + k) & mask] || 0; x[i] = s / dec; e += x[i] * x[i]; }
    if (e / x.length < 1e-7) return { period: 0, clarity: 0 };
    let run = 0; cmnd[0] = 1;
    for (let lag = 1; lag <= maxLag; lag++) {
      let s = 0; for (let i = 0; i < W; i++) { const q = x[i] - x[i + lag]; s += q * q; }
      d[lag] = s; run += s; cmnd[lag] = run > 0 ? (s * lag) / run : 1;
    }
    let best = -1, bv = 1;
    for (let lag = minLag; lag < maxLag; lag++) {
      if (cmnd[lag] < 0.14) { while (lag + 1 < maxLag && cmnd[lag + 1] < cmnd[lag]) lag++; best = lag; bv = cmnd[lag]; break; }
    }
    if (best < 0) for (let lag = minLag; lag < maxLag; lag++) if (cmnd[lag] < bv) { bv = cmnd[lag]; best = lag; }
    // a dip at half or a third of the lag that is almost as deep is the true cycle; the longer one just spans several
    if (best > 0) for (const q of [3, 2]) { const h = Math.round(best / q); if (h < minLag) continue; let b = h; for (let l = Math.max(minLag, h - 1); l <= h + 1; l++) if (cmnd[l] < cmnd[b]) b = l; if (cmnd[b] < bv + 0.1 && cmnd[b] < 0.3) { best = b; bv = cmnd[b]; break; } }
    if (best < 1 || bv > 0.42) return { period: 0, clarity: 0 };
    const a = d[best - 1], b = d[best], c = d[best + 1] ?? b, den = a - 2 * b + c;
    let p = (best + (den > 1e-9 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0)) * dec;
    // full-rate refinement around the coarse estimate
    const n = Math.min(this.W * dec, Math.round(p * 3)), c0 = Math.round(p); let bi = c0, bd = Infinity; const ds: number[] = [];
    const diff = (lag: number) => { let s = 0; for (let i = 0; i < n; i += 2) { const q = (buf[(start + i) & mask] || 0) - (buf[(start + i + lag) & mask] || 0); s += q * q; } return s; };
    for (let l = c0 - 3; l <= c0 + 3; l++) { const v = diff(l); ds.push(v); if (v < bd) { bd = v; bi = l; } }
    const k = bi - (c0 - 3); const A = ds[k - 1] ?? diff(bi - 1), C = ds[k + 1] ?? diff(bi + 1), D = A - 2 * bd + C;
    p = bi + (D > 1e-12 ? Math.max(-0.5, Math.min(0.5, (0.5 * (A - C)) / D)) : 0);
    return { period: p, clarity: 1 - bv };
  }
}
export interface PitchTrack { hop: number; sr: number; midi: Float32Array; clarity: Float32Array; rms: Float32Array }
/** Offline pitch curve for a whole clip. midi = 0 where unvoiced. */
export function trackPitch(x: Float32Array, sr: number, fmin = 70, fmax = 1100, onProgress?: (p: number) => void): PitchTrack {
  const hop = 256, det = new PitchDetector(sr, fmin, fmax), n = Math.ceil(x.length / hop);
  const midi = new Float32Array(n), clarity = new Float32Array(n), rms = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const c = i * hop, s = c - (det.win >> 1); let e = 0; const a = Math.max(0, c - 256), b = Math.min(x.length, c + 256);
    for (let k = a; k < b; k++) e += x[k] * x[k]; rms[i] = Math.sqrt(e / Math.max(1, b - a));
    if (rms[i] > 0.003 && s >= 0 && s + det.win < x.length) { const h = det.detect(x, s); if (h.period) { midi[i] = 69 + 12 * Math.log2(sr / h.period / 440); clarity[i] = h.clarity; } }
    if (onProgress && i % 2000 === 0) onProgress(i / n);
  }
  // remove single-frame outliers and octave blips
  for (let i = 2; i < n - 2; i++) if (midi[i]) { const w = [midi[i - 2], midi[i - 1], midi[i], midi[i + 1], midi[i + 2]].filter(Boolean).sort((p, q) => p - q); const m = w[w.length >> 1]; if (w.length < 3) midi[i] = 0; else if (Math.abs(midi[i] - m) > 3) midi[i] = m; }
  return { hop, sr, midi, clarity, rms };
}
export interface DetectedNote { s: number; e: number; m: number }
/** Segment a pitch track into sung notes (times in seconds). */
export function segmentNotes(t: PitchTrack): DetectedNote[] {
  const out: DetectedNote[] = [], dt = t.hop / t.sr, n = t.midi.length; let i = 0;
  while (i < n) {
    if (!t.midi[i]) { i++; continue; }
    let j = i, sum = 0, cnt = 0, off = 0; const vals: number[] = [];
    while (j < n) {
      if (!t.midi[j]) { let g = 0; while (j + g < n && !t.midi[j + g] && g < 5) g++; if (g >= 5 || j + g >= n) break; j += g; continue; }
      const mean = cnt ? sum / cnt : t.midi[j];
      if (cnt > 8 && Math.abs(t.midi[j] - mean) > 0.75) { off++; if (off > 9) { j -= 9; vals.length -= Math.min(9, vals.length); break; } } else off = 0;
      vals.push(t.midi[j]); sum += t.midi[j]; cnt++; if (cnt > 60) { sum -= sum / cnt; cnt--; } j++;
    }
    if (vals.length > 11) { vals.sort((a, b) => a - b); out.push({ s: i * dt, e: j * dt, m: vals[vals.length >> 1] }); }
    i = Math.max(j, i + 1);
  }
  return out;
}
