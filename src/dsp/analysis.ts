/** Signal analysis: tempo, key, loudness, silence, onsets, alignment, stem separation and vocal diagnostics. */
import { fftOf, hann } from './fft.ts';
import { Biquad } from './kernels.ts';
import { trackPitch, segmentNotes } from './pitch.ts';
import { NOTE_NAMES } from './scales.ts';
export const toMono = (ch: Float32Array[]) => { if (ch.length === 1) return ch[0]; const o = new Float32Array(ch[0].length); for (let i = 0; i < o.length; i++) o[i] = (ch[0][i] + ch[1][i]) * 0.5; return o; };
const dec = (x: Float32Array, k: number) => { const o = new Float32Array(Math.floor(x.length / k)); for (let i = 0; i < o.length; i++) { let s = 0; for (let j = 0; j < k; j++) s += x[i * k + j]; o[i] = s / k; } return o; };

export function onsetEnv(x: Float32Array, sr: number, hop = 512, N = 1024) {
  const f = fftOf(N), w = hann(N), n = Math.max(0, Math.floor((x.length - N) / hop)), e = new Float32Array(n), prev = new Float32Array(40), re = new Float32Array(N), im = new Float32Array(N);
  const edges = Array.from({ length: 41 }, (_, i) => Math.min(N / 2, Math.round((40 * (sr / 2.2 / 40) ** (i / 40) * N) / sr)));
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < N; k++) { re[k] = x[i * hop + k] * w[k]; im[k] = 0; } f.forward(re, im); let s = 0;
    for (let b = 0; b < 40; b++) { let m = 0; for (let k = edges[b]; k <= edges[b + 1]; k++) m += re[k] * re[k] + im[k] * im[k]; const l = Math.log10(1 + 1000 * m); if (i) s += Math.max(0, l - prev[b]); prev[b] = l; }
    e[i] = s;
  }
  return { env: e, rate: sr / hop };
}
export function detectBpm(ch: Float32Array[], sr0: number) {
  const k = Math.max(1, Math.round(sr0 / 22050)), sr = sr0 / k; let x = dec(toMono(ch), k); const cap = Math.floor(sr * 90); if (x.length > cap) { const s = Math.floor((x.length - cap) / 3); x = x.subarray(s, s + cap); }
  const { env, rate } = onsetEnv(x, sr, 256), n = env.length; if (n < rate * 3) return { bpm: 120, confidence: 0, beat: 0 };
  const e = new Float32Array(n), W = Math.round(rate * 0.4); let run = 0; for (let i = 0; i < n; i++) { run += env[i]; if (i >= W * 2) run -= env[i - W * 2]; e[Math.max(0, i - W)] = 0; } 
  let acc = 0; const cum = new Float32Array(n + 1); for (let i = 0; i < n; i++) { acc += env[i]; cum[i + 1] = acc; }
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - W), b = Math.min(n, i + W); e[i] = Math.max(0, env[i] - (cum[b] - cum[a]) / (b - a)); }
  const maxL = Math.ceil((rate * 60) / 50) * 4 + 4, ac = new Float32Array(maxL); let a0 = 1e-9; for (const v of e) a0 += v * v;
  for (let l = 1; l < maxL; l++) { let s = 0; for (let i = 0; i + l < n; i++) s += e[i] * e[i + l]; ac[l] = s / a0 * (n / (n - l)); }
  const at = (l: number) => { const i = Math.floor(l), f = l - i; return (ac[i] ?? 0) * (1 - f) + (ac[i + 1] ?? 0) * f; };
  const score = (bpm: number) => { const l = (rate * 60) / bpm; return (at(l) + 0.6 * at(l * 2) + 0.5 * at(l * 4) + 0.25 * at(l / 2)) * Math.exp(-0.5 * (Math.log2(bpm / 118) / 0.75) ** 2); };
  let best = 120, bv = -1, sum = 0, cnt = 0; for (let b = 60; b <= 200; b += 0.25) { const s = score(b); sum += Math.max(0, s); cnt++; if (s > bv) { bv = s; best = b; } }
  // refine with a comb over the whole excerpt, which resolves small tempo differences
  let rb = best, rv = -1, phase = 0; for (let b = best - 1.5; b <= best + 1.5; b += 0.02) { const l = (rate * 60) / b; for (let p = 0; p < l; p += 1) { let s = 0, c = 0; for (let t = p; t < n - 1; t += l) { const i = Math.round(t); s += e[i] + 0.5 * (e[i - 1] ?? 0) + 0.5 * e[i + 1]; c++; } s /= c; if (s > rv) { rv = s; rb = b; phase = p; } } }
  const snap = Math.round(rb); const bpm = Math.abs(rb - snap) < 0.12 ? snap : Math.round(rb * 100) / 100;
  return { bpm, confidence: Math.max(0, Math.min(1, (bv / (sum / cnt + 1e-9) - 1.4) / 2.6)), beat: phase / rate };
}
// key profiles from Albrecht and Shanahan (2013)
const KP_MAJ = [0.238, 0.006, 0.111, 0.006, 0.137, 0.094, 0.016, 0.214, 0.009, 0.08, 0.008, 0.081], KP_MIN = [0.22, 0.006, 0.104, 0.123, 0.019, 0.103, 0.012, 0.214, 0.062, 0.022, 0.061, 0.052];
/** Pitch-class energy of a mix, with the bass counted separately because it usually spells out the root. */
export function chromaOf(ch: Float32Array[], sr0: number) {
  const k = Math.max(1, Math.round(sr0 / 11025)), sr = sr0 / k, x = dec(toMono(ch), k), N = 8192, f = fftOf(N), w = hann(N), all = new Float32Array(12), bass = new Float32Array(12), hop = Math.max(N / 2, Math.floor((x.length - N) / 240));
  for (let s = 0; s + N <= Math.max(x.length, N); s += hop) {
    const re = new Float32Array(N), im = new Float32Array(N); let en = 0; for (let i = 0; i < N; i++) { const v = (x[s + i] || 0) * w[i]; re[i] = v; en += v * v; } if (en < 1e-4) continue; f.forward(re, im); const m = new Float32Array(N / 2); for (let b = 0; b < N / 2; b++) m[b] = Math.hypot(re[b], im[b]);
    const c = new Float32Array(12), l = new Float32Array(12); for (let b = Math.ceil((45 * N) / sr); b < (2000 * N) / sr; b++) { if (m[b] <= m[b - 1] || m[b] < m[b + 1]) continue; let loc = 0; for (let j = -12; j <= 12; j++) loc += m[Math.max(0, b + j)]; if (m[b] < (loc / 25) * 2) continue; const al = Math.log(m[b - 1] + 1e-9), be = Math.log(m[b] + 1e-9), ga = Math.log(m[b + 1] + 1e-9), fr = ((b + (0.5 * (al - ga)) / (al - 2 * be + ga || 1)) * sr) / N, p = 69 + 12 * Math.log2(fr / 440), r = Math.round(p); if (Math.abs(p - r) > 0.38) continue; const v = Math.sqrt(m[b]); c[((r % 12) + 12) % 12] += v; if (fr < 220) l[((r % 12) + 12) % 12] += v; }
    const mc = Math.max(1e-9, ...c), ml = Math.max(1e-9, ...l); for (let i = 0; i < 12; i++) { all[i] += c[i] / mc; bass[i] += l[i] / ml; }
  }
  return { all, bass };
}
/** The same, moment by moment: one set of twelve strengths every tenth of a second. */
export function chromaFrames(ch: Float32Array[], sr0: number) {
  const k = Math.max(1, Math.round(sr0 / 11025)), sr = sr0 / k, x = dec(toMono(ch), k), N = 4096, f = fftOf(N), w = hann(N), H = Math.round(sr * 0.1), c: Float32Array[] = [];
  for (let m = 0; m < x.length; m += H) { const re = new Float32Array(N), im = new Float32Array(N), o = new Float32Array(12); let en = 0; for (let i = 0; i < N; i++) { const v = (x[m - N / 2 + i] || 0) * w[i]; re[i] = v; en += v * v; } c.push(o); if (en < 1e-4) continue; f.forward(re, im); const g = new Float32Array(N / 2); for (let b = 0; b < N / 2; b++) g[b] = Math.hypot(re[b], im[b]);
    for (let b = Math.ceil((60 * N) / sr); b < (1600 * N) / sr; b++) { if (g[b] <= g[b - 1] || g[b] < g[b + 1]) continue; let loc = 0; for (let j = -10; j <= 10; j++) loc += g[Math.max(0, b + j)]; if (g[b] < (loc / 21) * 2) continue; const al = Math.log(g[b - 1] + 1e-9), be = Math.log(g[b] + 1e-9), ga = Math.log(g[b + 1] + 1e-9), fr = ((b + (0.5 * (al - ga)) / (al - 2 * be + ga || 1)) * sr) / N, p = 69 + 12 * Math.log2(fr / 440), r = Math.round(p); if (Math.abs(p - r) < 0.4) o[((r % 12) + 12) % 12] += Math.sqrt(g[b]); }
    const mx = Math.max(1e-9, ...o); for (let i = 0; i < 12; i++) o[i] /= mx; }
  return { c, hop: H / sr };
}
/** Which notes a voice spends its time on. Phrase endings count extra: melodies tend to come to rest on the home note. */
export function sungNotes(ch: Float32Array[], sr: number) { const x = toMono(ch), n = segmentNotes(trackPitch(x.length > sr * 150 ? x.subarray(0, sr * 150) : x, sr)), h = new Float32Array(12); let count = 0; n.forEach((q, i) => { const d = q.e - q.s; if (d < 0.08) return; const last = i === n.length - 1 || n[i + 1].s - q.e > 0.35, r = Math.round(q.m); h[((r % 12) + 12) % 12] += Math.min(1.5, d) * (last ? 1.5 : 1); count++; }); return { h, count }; }
export function keyFrom(parts: { h: ArrayLike<number>; w: number }[]) {
  const corr = (p: number[], c: ArrayLike<number>, r: number) => { let a = 0, b = 0, d = 0, mc = 0; for (let i = 0; i < 12; i++) mc += c[i] / 12; for (let i = 0; i < 12; i++) { const u = p[i] - 1 / 12, v = c[(i + r) % 12] - mc; a += u * v; b += u * u; d += v * v; } return d > 1e-12 ? a / Math.sqrt(b * d) : 0; }, tw = parts.reduce((a, p) => a + p.w, 0) || 1;
  const all: { key: number; scale: string; s: number }[] = []; for (let r = 0; r < 12; r++) for (const [scale, prof] of [['major', KP_MAJ], ['minor', KP_MIN]] as const) all.push({ key: r, scale, s: parts.reduce((a, p) => a + p.w * corr(prof, p.h, r), 0) / tw }); all.sort((a, b) => b.s - a.s);
  // C major and A minor hold the same notes, so confusing them does not change the tuning; confidence is about the set of notes
  const set = (k: { key: number; scale: string }) => (k.scale === 'major' ? k.key : (k.key + 3) % 12), rival = all.find(k => set(k) !== set(all[0]))!, nm = (k: { key: number; scale: string }) => `${NOTE_NAMES[k.key]} ${k.scale}`, rel = all[0].scale === 'major' ? { key: (all[0].key + 9) % 12, scale: 'minor' } : { key: (all[0].key + 3) % 12, scale: 'major' };
  return { key: all[0].key, scale: all[0].scale, confidence: Math.max(0, Math.min(1, (all[0].s - 0.35) * 0.9 + (all[0].s - rival.s) * 2.6)), alt: nm(all[1]), same: nm(rel), rival: { key: rival.key, scale: rival.scale } };
}
export function detectKey(ch: Float32Array[], sr0: number) { const c = chromaOf(ch, sr0); return keyFrom([{ h: c.all, w: 1 }, { h: c.bass, w: 0.08 }]); }
/** Everything musical in a project: backing audio, sung lines and written notes, weighed together. */
export function songKey(backing: { ch: Float32Array[]; sr: number }[], voices: { ch: Float32Array[]; sr: number }[], midi: number[] | null, midiBass: number[] | null) {
  const parts: { h: ArrayLike<number>; w: number }[] = []; for (const b of backing) { const c = chromaOf(b.ch, b.sr); if (Math.max(...c.all) > 0) parts.push({ h: c.all, w: 1 / backing.length }, { h: c.bass, w: 0.08 / backing.length }); } let sung = 0; for (const v of voices) { const s = sungNotes(v.ch, v.sr); sung += s.count; if (s.count > 2) parts.push({ h: s.h, w: (Math.min(1, s.count / 24) * 0.7) / voices.length }); } if (midi) parts.push({ h: midi, w: 1 }); if (midiBass) parts.push({ h: midiBass, w: 0.12 }); return parts.length ? { ...keyFrom(parts), sung } : null;
}
/** BS.1770 K-weighting, derived for any sample rate. */
export function kWeight(sr: number) {
  const a = new Biquad(sr), b = new Biquad(sr); let K = Math.tan((Math.PI * 1681.974450955533) / sr), Q = 0.7071752369554196; const Vh = 10 ** (3.999843853973347 / 20), Vb = Vh ** 0.4996667741545416; let d = 1 + K / Q + K * K;
  a.b0 = (Vh + (Vb * K) / Q + K * K) / d; a.b1 = (2 * (K * K - Vh)) / d; a.b2 = (Vh - (Vb * K) / Q + K * K) / d; a.a1 = (2 * (K * K - 1)) / d; a.a2 = (1 - K / Q + K * K) / d;
  K = Math.tan((Math.PI * 38.13547087602444) / sr); Q = 0.5003270373238773; d = 1 + K / Q + K * K; b.b0 = 1; b.b1 = -2; b.b2 = 1; b.a1 = (2 * (K * K - 1)) / d; b.a2 = (1 - K / Q + K * K) / d; return [a, b];
}
/** ITU-R BS.1770 integrated loudness with gating. */
export function loudness(ch: Float32Array[], sr: number) {
  const z = ch.map(c => { const [a, b] = kWeight(sr), o = new Float32Array(c.length); for (let i = 0; i < c.length; i++) o[i] = b.tick(a.tick(c[i])); return o; });
  const B = Math.round(sr * 0.4), H = Math.round(sr * 0.1), bl: number[] = []; for (let s = 0; s + B <= z[0].length; s += H) { let e = 0; for (const c of z) { let q = 0; for (let i = s; i < s + B; i++) q += c[i] * c[i]; e += q / B; } bl.push(ch.length === 1 ? e * 2 : e); }
  const L = (e: number) => -0.691 + 10 * Math.log10(e + 1e-12), avg = (a: number[]) => a.reduce((p, q) => p + q, 0) / Math.max(1, a.length); const g1 = bl.filter(e => L(e) > -70), rel = L(avg(g1)) - 10, g2 = g1.filter(e => L(e) > rel);
  let peak = 0; for (const c of ch) for (let i = 0; i < c.length; i++) { const v = Math.abs(c[i]); if (v > peak) peak = v; }
  return { lufs: g2.length ? L(avg(g2)) : -70, peak: 20 * Math.log10(Math.max(peak, 1e-6)) };
}
/** Silent spans in seconds. The timeline is never moved, spans are only muted. */
export function findSilence(ch: Float32Array[], sr: number, thrDb: number, minSil = 0.35, pad = 0.09): [number, number][] {
  const x = toMono(ch), H = Math.round(sr * 0.01), thr = 10 ** (thrDb / 20), n = Math.floor(x.length / H), on = new Uint8Array(n); for (let i = 0; i < n; i++) { let e = 0; for (let k = 0; k < H; k++) e += x[i * H + k] ** 2; on[i] = Math.sqrt(e / H) > thr ? 1 : 0; }
  for (let i = 0; i < n;) { if (!on[i]) { i++; continue; } let j = i; while (j < n && on[j]) j++; if (j - i < 3) on.fill(0, i, j); i = j; }
  const out: [number, number][] = []; for (let i = 0; i < n;) { if (on[i]) { i++; continue; } let j = i; while (j < n && !on[j]) j++; const a = i ? i * 0.01 + pad * 1.6 : 0, b = j < n ? j * 0.01 - pad : x.length / sr; if (b - a >= minSil) out.push([a, b]); i = j; } return out;
}
export function autoSilenceThreshold(ch: Float32Array[], sr: number) { const x = toMono(ch), H = Math.round(sr * 0.05), l: number[] = []; for (let s = 0; s + H < x.length; s += H) { let e = 0; for (let k = 0; k < H; k++) e += x[s + k] ** 2; l.push(10 * Math.log10(e / H + 1e-10)); } l.sort((a, b) => a - b); const lo = l[Math.floor(l.length * 0.1)] ?? -80, hi = l[Math.floor(l.length * 0.9)] ?? -20; return Math.max(-65, Math.min(-28, lo + Math.min(14, (hi - lo) * 0.35))); }
/** Syllable onsets for vocals (seconds). */
export function onsets(ch: Float32Array[], sr: number): number[] {
  const x = toMono(ch), { env, rate } = onsetEnv(x, sr, 256), W = Math.round(rate * 0.12), out: number[] = []; let mx = 0; for (const v of env) mx = Math.max(mx, v); let last = -9;
  for (let i = 2; i < env.length - 2; i++) { let m = 0, c = 0; for (let k = Math.max(0, i - W); k < Math.min(env.length, i + W); k++) { m += env[k]; c++; } if (env[i] > (m / c) * 1.7 && env[i] > mx * 0.12 && env[i] >= env[i - 1] && env[i] > env[i + 1] && i - last > rate * 0.11) { out.push((i * 256 + 384) / sr); last = i; } } return out;
}
export function timingMap(ch: Float32Array[], sr: number, clipStart: number, grid: number, strength: number, maxShift = 0.12): { map: [number, number][]; moved: number } {
  const map: [number, number][] = []; let moved = 0, prev = -1; for (const o of onsets(ch, sr)) { const t = clipStart + o, q = Math.round(t / grid) * grid, d = q - t; if (Math.abs(d) > maxShift) continue; const dst = o + d * strength; if (dst - prev < 0.06 || dst < 0) continue; map.push([o, dst]); if (Math.abs(d * strength) > 0.004) moved++; prev = dst; } return { map, moved };
}
function features(x: Float32Array, sr: number, H: number) {
  const N = 1024, f = fftOf(N), w = hann(N), n = Math.max(1, Math.floor((x.length - N) / H)), D = 14, out = new Float32Array(n * D), re = new Float32Array(N), im = new Float32Array(N), ed = Array.from({ length: 13 }, (_, i) => Math.round((120 * (9000 / 120) ** (i / 12) * N) / sr)), en = new Float32Array(n);
  for (let i = 0; i < n; i++) { for (let k = 0; k < N; k++) { re[k] = x[i * H + k] * w[k]; im[k] = 0; } f.forward(re, im); let tot = 0; for (let b = 0; b < 12; b++) { let m = 1e-7; for (let k = ed[b]; k <= ed[b + 1]; k++) m += re[k] ** 2 + im[k] ** 2; out[i * D + b] = Math.log10(m); tot += m; } let mean = 0; for (let b = 0; b < 12; b++) mean += out[i * D + b] / 12; for (let b = 0; b < 12; b++) out[i * D + b] = (out[i * D + b] - mean) * 0.7; en[i] = Math.log10(tot); out[i * D + 12] = en[i]; if (i) out[i * D + 13] = Math.max(-1, Math.min(2, (en[i] - en[i - 1]) * 1.5)); }
  let hi = -9; for (const v of en) hi = Math.max(hi, v); for (let i = 0; i < n; i++) out[i * D + 12] = Math.max(-4, out[i * D + 12] - hi) * 0.8; return { out, n, D, en, hi };
}
/** Aligns `b` to `a` with banded dynamic time warping. offA/offB: clip starts in seconds. Returns a warp map for b. */
export function alignVocals(a: Float32Array[], srA: number, startA: number, b: Float32Array[], srB: number, startB: number, tightness = 0.85, maxShift = 0.3) {
  const HS = 0.01, A = features(toMono(a), srA, Math.round(srA * HS)), B = features(toMono(b), srB, Math.round(srB * HS)), D = A.D, shift = Math.round((startB - startA) / HS), R = Math.round(maxShift / HS), W = 2 * R + 1, INF = 1e9;
  const cost = new Float32Array(B.n * W).fill(INF), from = new Int8Array(B.n * W), dist = (i: number, j: number) => { let s = 0; for (let k = 0; k < D; k++) { const q = B.out[i * D + k] - A.out[j * D + k]; s += q * q; } return Math.sqrt(s); };
  for (let i = 0; i < B.n; i++) for (let r = 0; r < W; r++) { const j = i + shift + r - R; if (j < 0 || j >= A.n) continue; const c = dist(i, j) + Math.abs(r - R) * 0.003; if (!i) { cost[r] = c; continue; } let m = cost[(i - 1) * W + r], g = 0; if (r + 1 < W && cost[(i - 1) * W + r + 1] + 0.25 < m) { m = cost[(i - 1) * W + r + 1] + 0.25; g = 1; } if (r > 0 && cost[(i - 1) * W + r - 1] + 0.25 < m) { m = cost[(i - 1) * W + r - 1] + 0.25; g = -1; } if (m >= INF) m = 0; cost[i * W + r] = m + c; from[i * W + r] = g; }
  let r = R, bv = INF; for (let k = 0; k < W; k++) if (cost[(B.n - 1) * W + k] < bv) { bv = cost[(B.n - 1) * W + k]; r = k; }
  const sh = new Float32Array(B.n); for (let i = B.n - 1; i >= 0; i--) { sh[i] = (r - R) * HS; r = Math.max(0, Math.min(W - 1, r + from[i * W + r])); }
  // only anchor on real syllable starts, and only where both parts are singing
  const map: [number, number][] = []; let pd = -1, sum = 0, mx = 0;
  for (const o of onsets(b, srB)) { const i = Math.min(B.n - 1, Math.round(o / HS)), j = i + shift + Math.round(sh[i] / HS); if (j < 0 || j >= A.n || A.en[j] < A.hi - 3.4) continue; const d = sh[i] * tightness, dst = o + d; if (dst - pd < 0.07 || dst < 0) continue; const last = map[map.length - 1]; if (last) { const q = (o - last[0]) / (dst - last[1]); if (q < 0.5 || q > 2) continue; } map.push([o, dst]); pd = dst; sum += Math.abs(d); mx = Math.max(mx, Math.abs(d)); }
  return { map, avg: map.length ? sum / map.length : 0, max: mx };
}
/** Centre-channel spectral separation. Needs a stereo mix with a centred vocal. */
export function separateCentre(ch: Float32Array[], sr: number, prog?: (p: number) => void) {
  const [L, R] = ch, len = L.length, N = 4096, H = 1024, f = fftOf(N), w = hann(N), v = [new Float32Array(len), new Float32Array(len)], ins = [new Float32Array(len), new Float32Array(len)], nm = new Float32Array(len), lo = Math.round((130 * N) / sr), hi = Math.round((15000 * N) / sr), hist: Float32Array[] = [], g = new Float32Array(N / 2 + 1); let wide = 0, tot = 1e-9;
  for (let s = -N / 2, fr = 0; s < len; s += H, fr++) {
    const re = new Float32Array(N), im = new Float32Array(N); for (let i = 0; i < N; i++) { const k = s + i; if (k >= 0 && k < len) { re[i] = L[k] * w[i]; im[i] = R[k] * w[i]; nm[k] += w[i] * w[i]; } } f.forward(re, im);
    const vr = new Float32Array(N), vi = new Float32Array(N), mag = new Float32Array(N / 2 + 1), lr = new Float32Array(N / 2 + 1), sim = new Float32Array(N / 2 + 1);
    for (let k = 0; k <= N / 2; k++) { const q = (N - k) & (N - 1), a = (re[k] + re[q]) / 2, b = (im[k] - im[q]) / 2, c = (im[k] + im[q]) / 2, d = (re[q] - re[k]) / 2, p = a * a + b * b + c * c + d * d; mag[k] = Math.sqrt(p); sim[k] = p > 1e-12 ? Math.max(0, (2 * (a * c + b * d)) / p) : 0; wide += p * (1 - sim[k]); tot += p; }
    // steady harmonic/percussive hints: drums and bass sit in the centre too
    hist.push(mag); if (hist.length > 9) hist.shift();
    for (let k = 0; k <= N / 2; k++) { let m = k < lo || k > hi ? 0 : sim[k] ** 6; if (m > 0.02 && hist.length > 4) { let t = 0; for (const h of hist) t += h[k]; t /= hist.length; let fq = 0; for (let j = Math.max(0, k - 8); j <= Math.min(N / 2, k + 8); j++) fq += mag[j]; fq /= 17; m *= Math.min(1, (t * 1.6) / (fq + 1e-9)) ** 0.7; } g[k] += (m - g[k]) * 0.6; lr[k] = g[k]; }
    for (let k = 0; k <= N / 2; k++) { const q = (N - k) & (N - 1), m = lr[k]; vr[k] = re[k] * m; vi[k] = im[k] * m; vr[q] = re[q] * m; vi[q] = im[q] * m; }
    f.inverse(vr, vi); for (let i = 0; i < N; i++) { const k = s + i; if (k >= 0 && k < len) { v[0][k] += vr[i] * w[i]; v[1][k] += vi[i] * w[i]; } } if (prog && fr % 32 === 0) prog((s + N) / len);
  }
  for (let i = 0; i < len; i++) for (let c = 0; c < 2; c++) { v[c][i] /= Math.max(nm[i], 0.1); ins[c][i] = ch[c][i] - v[c][i]; } return { vocals: v, rest: ins, width: wide / tot };
}
export interface Diagnosis { rms: number; peak: number; crest: number; floor: number; low: number; mud: number; harsh: number; sib: number; air: number; clipped: number; dyn: number; notes: number; offKey: number; offCents: number; lufs: number }
export function diagnose(ch: Float32Array[], sr: number, key: number, scaleNotes: number[]): Diagnosis {
  const x = toMono(ch), N = 2048, f = fftOf(N), w = hann(N), acc = new Float64Array(N / 2 + 1), lv: number[] = []; let peak = 0, clipped = 0; for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > peak) peak = v; if (v > 0.985) clipped++; }
  const H = Math.round(sr * 0.05); for (let s = 0; s + H < x.length; s += H) { let e = 0; for (let k = 0; k < H; k++) e += x[s + k] ** 2; lv.push(10 * Math.log10(e / H + 1e-10)); } const so = [...lv].sort((a, b) => a - b), floor = so[Math.floor(so.length * 0.05)] ?? -90, act = so.filter(v => v > Math.max(-55, (so[so.length - 1] ?? -20) - 30)), md = act[act.length >> 1] ?? -90;
  let fr = 0, sib = 0; const hop = Math.max(N, Math.floor(x.length / 600)); for (let s = 0; s + N < x.length; s += hop) { const re = new Float32Array(N), im = new Float32Array(N); let e = 0; for (let i = 0; i < N; i++) { re[i] = x[s + i] * w[i]; e += re[i] ** 2; } if (e / N < 1e-6) continue; f.forward(re, im); let hi = 0, t = 1e-9; for (let k = 1; k <= N / 2; k++) { const p = re[k] ** 2 + im[k] ** 2, fz = (k * sr) / N; acc[k] += p; t += p; if (fz > 4800 && fz < 11000) hi += p; } if (hi / t > 0.4) sib += Math.sqrt(hi); fr++; }
  const band = (a: number, b: number) => { let s = 0; for (let k = Math.ceil((a * N) / sr); k <= Math.min(N / 2, (b * N) / sr); k++) s += acc[k]; return s; }, tot = band(60, 14000) + 1e-9, q = (a: number, b: number) => 10 * Math.log10(band(a, b) / tot + 1e-9);
  const pt = trackPitch(x.length > sr * 60 ? x.subarray(0, sr * 60) : x, sr), ns = segmentNotes(pt); let off = 0, cents = 0; for (const n of ns) { const pc = (((n.m - key) % 12) + 12) % 12; let d = 9; for (const c of scaleNotes) d = Math.min(d, Math.abs(pc - c), 12 - Math.abs(pc - c)); cents += d * 100; if (d > 0.35) off++; }
  return { rms: md, peak: 20 * Math.log10(peak + 1e-7), crest: 20 * Math.log10(peak + 1e-7) - md, floor, low: q(20, 95), mud: q(200, 450), harsh: q(2500, 5000), sib: 20 * Math.log10(sib / Math.max(1, fr) / Math.sqrt(tot / Math.max(1, fr)) + 1e-6), air: q(9000, 16000), clipped, dyn: (act[Math.floor(act.length * 0.92)] ?? 0) - (act[Math.floor(act.length * 0.15)] ?? 0), notes: ns.length, offKey: ns.length ? off / ns.length : 0, offCents: ns.length ? cents / ns.length : 0, lufs: loudness(ch, sr).lufs };
}
/** Multi-resolution waveform peaks: interleaved min/max per 256 samples. */
export function peaksOf(ch: Float32Array[]) { const x = ch[0], y = ch[1], B = 256, n = Math.ceil(x.length / B), o = new Int8Array(n * 2); for (let i = 0; i < n; i++) { let a = 0, b = 0; const e = Math.min(x.length, (i + 1) * B); for (let k = i * B; k < e; k++) { const v = y ? (x[k] + y[k]) * 0.5 : x[k]; if (v < a) a = v; if (v > b) b = v; } o[i * 2] = Math.max(-127, a * 127); o[i * 2 + 1] = Math.min(127, b * 127); } return o; }
/** Typical level while the performer is actually making sound, ignoring the gaps. */
export function activeLevel(ch: Float32Array[], sr: number) { const x = toMono(ch), H = Math.round(sr * 0.05), l: number[] = []; for (let s = 0; s + H <= x.length; s += H) { let e = 0; for (let k = 0; k < H; k++) e += x[s + k] ** 2; l.push(10 * Math.log10(e / H + 1e-10)); } l.sort((a, b) => a - b); const top = l[Math.floor(l.length * 0.95)] ?? -90, on = l.filter(v => v > Math.max(-62, top - 22)); return { rms: on.length ? 10 * Math.log10(on.reduce((a, v) => a + 10 ** (v / 10), 0) / on.length) : -90, floor: l[Math.floor(l.length * 0.05)] ?? -90 }; }
