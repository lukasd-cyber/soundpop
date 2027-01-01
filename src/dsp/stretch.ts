/** Offline time-stretch and pitch-shift: phase vocoder with peak locking, transient reset and optional formant correction; WSOLA for warp maps. */
import { fftOf, hann } from './fft.ts';
type Prog = (p: number) => void;
export function resample(x: Float32Array, ratio: number): Float32Array {
  // windowed-sinc; ratio = input samples per output sample
  const n = Math.max(1, Math.floor(x.length / ratio)), out = new Float32Array(n), H = 16, cut = Math.min(1, 1 / ratio), T = 512, tab = new Float32Array((H + 1) * T + 2);
  for (let i = 0; i < tab.length; i++) { const t = i / T; tab[i] = t >= H ? 0 : (t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t)) * (0.5 + 0.5 * Math.cos((Math.PI * t) / H)); }
  const span = Math.ceil(H / cut);
  for (let i = 0; i < n; i++) { const c = i * ratio, k0 = Math.floor(c); let s = 0; for (let k = k0 - span + 1; k <= k0 + span; k++) { if (k < 0 || k >= x.length) continue; const t = Math.abs(c - k) * cut; if (t < H) s += x[k] * tab[(t * T) | 0]; } out[i] = s * cut; }
  return out;
}
export function vocode(ch: Float32Array[], sr: number, stretch: number, prog?: Prog): Float32Array[] {
  if (Math.abs(stretch - 1) < 1e-5) return ch.map(c => c.slice());
  // beyond double speed the frames would step over parts of the sound, so get there by halves and nothing is skipped
  if (stretch < 0.5) return vocode(vocode(ch, sr, 0.5, prog), sr, stretch * 2, prog);
  const N = sr > 60000 ? 8192 : 4096, Hs = N / 4, f = fftOf(N), w = hann(N), bins = N / 2 + 1, len = ch[0].length, outLen = Math.round(len * stretch), nCh = ch.length;
  const out = ch.map(() => new Float32Array(outLen + N * 2)), norm = new Float32Array(outLen + N * 2);
  const re = ch.map(() => new Float32Array(N)), im = ch.map(() => new Float32Array(N)), pr = new Float32Array(N), pi = new Float32Array(N);
  const mag = new Float32Array(bins), prevMag = new Float32Array(bins), phOut = new Float32Array(bins), rot = new Float32Array(bins); const peaks = new Int32Array(bins);
  const frames = Math.ceil((outLen + N) / Hs); let first = true, fluxAvg = 0;
  const mix = new Float32Array(len); for (const c of ch) for (let i = 0; i < len; i++) mix[i] += c[i] / nCh;
  const load = (src: Float32Array, at: number, r: Float32Array, m: Float32Array) => { for (let i = 0; i < N; i++) { const k = at + i; r[i] = k >= 0 && k < len ? src[k] * w[i] : 0; m[i] = 0; } };
  for (let fr = 0; fr < frames; fr++) {
    const os = fr * Hs - N / 2, is = Math.round((os + N / 2) / stretch) - N / 2;
    // phase advance is measured between two input frames exactly Hs apart
    load(mix, is, pr, pi); f.forward(pr, pi); const cr = pr.slice(0, bins), ci = pi.slice(0, bins);
    load(mix, is - Hs, pr, pi); f.forward(pr, pi);
    let flux = 0, tot = 1e-9; for (let k = 0; k < bins; k++) { mag[k] = Math.hypot(cr[k], ci[k]); flux += Math.max(0, mag[k] - prevMag[k]); tot += mag[k]; prevMag[k] = mag[k]; }
    const fl = flux / tot, transient = fl > 0.45 && fl > fluxAvg * 1.9; fluxAvg += (fl - fluxAvg) * 0.15;
    if (first || transient) { for (let k = 0; k < bins; k++) { phOut[k] = Math.atan2(ci[k], cr[k]); rot[k] = 0; } first = false; }
    else {
      let np = 0; for (let k = 2; k < bins - 2; k++) if (mag[k] > mag[k - 1] && mag[k] > mag[k + 1] && mag[k] > mag[k - 2] && mag[k] > mag[k + 2]) peaks[np++] = k;
      if (!np) peaks[np++] = 1;
      for (let q = 0; q < np; q++) {
        const pk = peaks[q], a = Math.atan2(ci[pk], cr[pk]), b = Math.atan2(pi[pk], pr[pk]), r = phOut[pk] + (a - b) - a, lo = q ? (peaks[q - 1] + pk) >> 1 : 0, hi = q < np - 1 ? (pk + peaks[q + 1]) >> 1 : bins - 1;
        for (let k = lo; k <= hi; k++) rot[k] = r;
      }
      for (let k = 0; k < bins; k++) { let p = Math.atan2(ci[k], cr[k]) + rot[k]; p -= 2 * Math.PI * Math.round(p / (2 * Math.PI)); phOut[k] = p; }
    }
    for (let c = 0; c < nCh; c++) {
      const R = re[c], I = im[c]; load(ch[c], is, R, I); f.forward(R, I);
      for (let k = 0; k < bins; k++) { const cs = Math.cos(rot[k]), sn = Math.sin(rot[k]), a = R[k], b = I[k]; R[k] = a * cs - b * sn; I[k] = a * sn + b * cs; if (k && k < N / 2) { R[N - k] = R[k]; I[N - k] = -I[k]; } }
      f.inverse(R, I); for (let i = 0; i < N; i++) { const o = os + i; if (o >= 0 && o < out[c].length) out[c][o] += R[i] * w[i]; }
    }
    for (let i = 0; i < N; i++) { const o = os + i; if (o >= 0 && o < norm.length) norm[o] += w[i] * w[i]; }
    if (prog && fr % 64 === 0) prog(fr / frames);
  }
  return out.map(o => { const r = o.subarray(0, outLen).slice(); for (let i = 0; i < outLen; i++) r[i] /= Math.max(norm[i], 0.1); return r; });
}
/** Move the spectral envelope of `y` back onto that of `x` (same length) after a pitch shift. */
function matchFormants(x: Float32Array[], y: Float32Array[], sr: number): Float32Array[] {
  const N = 2048, H = N / 4, f = fftOf(N), w = hann(N), q = Math.round(sr * 0.0016), bins = N / 2 + 1, len = y[0].length;
  const env = (r: Float32Array, m: Float32Array) => { const a = new Float32Array(N), b = new Float32Array(N); for (let k = 0; k < N; k++) a[k] = Math.log(Math.hypot(r[k], m[k]) + 1e-5); f.forward(a, b); for (let k = 0; k < N; k++) { const d = Math.min(k, N - k); if (d > q) a[k] = b[k] = 0; } f.inverse(a, b); return a; };
  return y.map((Y, c) => {
    const X = x[Math.min(c, x.length - 1)], out = new Float32Array(len), nm = new Float32Array(len);
    for (let s = -N / 2; s < len; s += H) {
      const xr = new Float32Array(N), xi = new Float32Array(N), yr = new Float32Array(N), yi = new Float32Array(N);
      for (let i = 0; i < N; i++) { const k = s + i; if (k >= 0 && k < len) { xr[i] = (X[k] || 0) * w[i]; yr[i] = Y[k] * w[i]; } }
      f.forward(xr, xi); f.forward(yr, yi); const ex = env(xr, xi), ey = env(yr, yi);
      for (let k = 0; k < bins; k++) { const g = Math.exp(Math.max(-2.5, Math.min(2.5, ex[k] - ey[k]))); yr[k] *= g; yi[k] *= g; if (k && k < N / 2) { yr[N - k] = yr[k]; yi[N - k] = -yi[k]; } }
      f.inverse(yr, yi); for (let i = 0; i < N; i++) { const k = s + i; if (k >= 0 && k < len) { out[k] += yr[i] * w[i]; nm[k] += w[i] * w[i]; } }
    }
    for (let i = 0; i < len; i++) out[i] /= Math.max(nm[i], 0.1); return out;
  });
}
export function stretchPitch(ch: Float32Array[], sr: number, stretch: number, semis: number, keepFormant: boolean, prog?: Prog): Float32Array[] {
  const r = 2 ** (semis / 12); if (Math.abs(semis) < 0.001) return vocode(ch, sr, stretch, prog);
  const target = Math.round(ch[0].length * stretch); let y: Float32Array[] = vocode(ch, sr, stretch * r, prog).map(c => { const z = resample(c, r), o = new Float32Array(target); o.set(z.subarray(0, target)); return o; });
  if (keepFormant) { const ref = Math.abs(stretch - 1) < 1e-5 ? ch : vocode(ch, sr, stretch); y = matchFormants(ref, y, sr); }
  return y;
}
/** Waveform-similarity overlap-add following a piecewise-linear map of [source, destination] seconds. Sources keep their pitch. */
export function warpTime(ch: Float32Array[], sr: number, map: [number, number][]): Float32Array[] {
  const len = ch[0].length, end = len / sr, pts = [...map].sort((a, b) => a[1] - b[1]);
  if (!pts.length || pts[0][1] > 0.001) pts.unshift([0, 0]); const L = pts[pts.length - 1]; if (L[0] < end) pts.push([end, L[1] + end - L[0]]);
  const outLen = Math.ceil(pts[pts.length - 1][1] * sr), W = Math.round(sr * 0.042) & ~1, H = W / 2, S = Math.round(sr * 0.011), w = hann(W), out = ch.map(() => new Float32Array(outLen + W));
  const mono = new Float32Array(len); for (const c of ch) for (let i = 0; i < len; i++) mono[i] += c[i];
  let seg = 0, prev = 0;
  for (let o = 0; o < outLen; o += H) {
    const t = o / sr; while (seg < pts.length - 2 && t >= pts[seg + 1][1]) seg++;
    const [a, A] = pts[seg], [b, B] = pts[seg + 1], src = Math.round((a + ((t - A) / Math.max(1e-6, B - A)) * (b - a)) * sr); let best = src;
    if (o) { const want = prev + H; if (Math.abs(want - src) < 3) best = want; else { let bv = -Infinity; for (let d = -S; d <= S; d += 2) { let s = 0, e = 1e-6; for (let i = 0; i < H; i += 4) { const y = mono[src + d + i] || 0; s += y * (mono[want + i] || 0); e += y * y; } const v = s / Math.sqrt(e); if (v > bv) { bv = v; best = src + d; } } } }
    for (let c = 0; c < ch.length; c++) for (let i = 0; i < W; i++) { const k = best + i - (o ? 0 : 0); if (k >= 0 && k < len) out[c][o + i] += ch[c][k] * (o === 0 && i < H ? 1 : w[i]); }
    prev = best;
  }
  return out.map(o => o.subarray(0, outLen).slice());
}
