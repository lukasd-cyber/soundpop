/** AI harmonies. A small neural network, trained by us on public-domain chorales, works out which chord fits under each sung note.
 *  The backing track is weighed in when there is one, then a search picks harmony lines that move smoothly between good notes. */
import { NET } from './harmonynet.ts';
import { chromaFrames, toMono } from './analysis.ts';
import { segmentNotes, trackPitch, type DetectedNote } from './pitch.ts';
import { renderRatioCurve } from './psola.ts';
import { SCALES } from './scales.ts';
interface Net { gru: { W: Float32Array; U: Float32Array; b: Float32Array; i: number }[]; o: Float32Array; ob: Float32Array }
let net: Net | null = null;
function load(): Net {
  if (net) return net; const s = atob(NET.data), M: Float32Array[] = []; let k = 0;
  for (const [shape, scale] of NET.meta) { const n = shape.reduce((a, b) => a * b, 1), x = new Float32Array(n); for (let i = 0; i < n; i++, k++) x[i] = ((s.charCodeAt(k) << 24) >> 24) * scale; M.push(x); }
  return (net = { gru: [0, 1, 2, 3].map(i => ({ W: M[i * 3], U: M[i * 3 + 1], b: M[i * 3 + 2], i: NET.meta[i * 3][0][0] })), o: M[12], ob: M[13] });
}
const sig = (x: number) => 1 / (1 + Math.exp(-x));
function gru(g: Net['gru'][0], X: Float32Array[], rev: boolean): Float32Array[] {
  const h = NET.h, out: Float32Array[] = new Array(X.length); let c = new Float32Array(h); const a = new Float32Array(3 * h), u = new Float32Array(3 * h), rn = new Float32Array(h);
  for (let q = 0; q < X.length; q++) { const t = rev ? X.length - 1 - q : q, x = X[t]; a.set(g.b); u.fill(0); for (let i = 0; i < g.i; i++) if (x[i]) for (let j = 0; j < 3 * h; j++) a[j] += x[i] * g.W[i * 3 * h + j]; for (let i = 0; i < h; i++) for (let j = 0; j < 3 * h; j++) u[j] += c[i] * g.U[i * 3 * h + j]; for (let j = 0; j < h; j++) rn[j] = Math.tanh(a[2 * h + j] + sig(a[j] + u[j]) * u[2 * h + j]); const n = new Float32Array(h); for (let j = 0; j < h; j++) { const z = sig(a[h + j] + u[h + j]); n[j] = (1 - z) * c[j] + z * rn[j]; } out[t] = c = n; }
  return out;
}
/** Raw scores for the eight chords the network knows, one row per note. */
export function chordScores(X: Float32Array[]): Float32Array[] {
  const N = load(), h = NET.h, join = (a: Float32Array[], b: Float32Array[]) => a.map((x, i) => { const o = new Float32Array(2 * h); o.set(x); o.set(b[i], h); return o; }), one = join(gru(N.gru[0], X, false), gru(N.gru[1], X, true)), two = join(gru(N.gru[2], one, false), gru(N.gru[3], one, true));
  return two.map(x => { const o = new Float32Array(8); for (let j = 0; j < 8; j++) { o[j] = N.ob[j]; for (let i = 0; i < 2 * h; i++) o[j] += x[i] * N.o[i * 8 + j]; } return o; });
}
/** Chords in the key: root above the home note, then the three notes. Minor songs also get the major chord on the fifth. */
const TRI = { maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6] } as const, Q = (l: [number, keyof typeof TRI][]) => l.map(([r, q]) => TRI[q].map(x => (x + r) % 12));
export const CHORDS: Record<string, number[][]> = { major: Q([[0, 'maj'], [2, 'min'], [4, 'min'], [5, 'maj'], [7, 'maj'], [9, 'min'], [11, 'dim']]), minor: Q([[0, 'min'], [2, 'dim'], [3, 'maj'], [5, 'min'], [7, 'min'], [8, 'maj'], [10, 'maj'], [7, 'maj']]) };
export type Part = 'high' | 'low' | 'lower' | 'octave';
/** For each part: smallest, largest and preferred distance from the lead, in semitones. */
const RANGE: Record<Part, [number, number, number]> = { high: [3, 9, 4], low: [-9, -3, -4], lower: [-14, -5, -8], octave: [-12, -12, -12] };
const mod = (x: number) => ((x % 12) + 12) % 12;
export interface Plan { lead: number[]; chords: number[]; parts: number[][]; fit: number }
/** Choose the notes. `heard` gives how strongly each of the 12 notes sounds in the backing between two times, or null. */
export function planHarmony(notes: DetectedNote[], key: number, scale: 'major' | 'minor', want: Part[], beat = 0, start = 0, heard?: (s: number, e: number) => Float32Array | null, others: number[][] = []): Plan {
  const sc = SCALES[scale], n = notes.length, ch = CHORDS[scale]; if (!n) return { lead: [], chords: [], parts: want.map(() => []), fit: 1 };
  const dur = notes.map(q => q.e - q.s), typical = [...dur].sort((a, b) => a - b)[n >> 1] || 0.3, unit = beat || Math.max(0.2, typical * 1.3); let ok = 0, all = 0;
  const lead = notes.map((q, i) => { let b = Math.round(q.m), d = 9; for (let m = Math.floor(q.m) - 2; m <= q.m + 2; m++) if (sc.includes(mod(m - key)) && Math.abs(m - q.m) < d) { d = Math.abs(m - q.m); b = m; } all += dur[i]; if (sc.includes(mod(Math.round(q.m) - key))) ok += dur[i]; return b; });
  const X = notes.map((q, i) => { const x = new Float32Array(18), pos = beat ? ((q.s + start) / beat) % 4 : 0; x[mod(lead[i] - key)] = 1; x[12] = scale === 'minor' ? 1 : 0; x[13] = Math.log2(Math.max(dur[i] / unit, 0.125)) / 3; if (beat) { x[14] = Math.min(pos, 4 - pos) < 0.25 ? 1 : 0; x[15] = 1; } x[16] = !i || q.s - notes[i - 1].e > 0.25 * unit ? 1 : 0; x[17] = i ? Math.max(-1, Math.min(1, (lead[i] - lead[i - 1]) / 12)) : 0; return x; });
  const S = chordScores(X).map((s, i) => { const t = [...s.subarray(0, ch.length)], mx = Math.max(...t), Z = Math.log(t.reduce((a, v) => a + Math.exp(v - mx), 0)) + mx, h = heard?.(notes[i].s, notes[i].e); return t.map((v, c) => { let r = v - Z; if (h) { let tot = 1e-6, on = 0; for (let k = 0; k < 12; k++) tot += h[k]; for (const k of ch[c]) on += h[mod(k + key)]; r = r * 0.5 + (on / tot) * 9; } return r; }); });
  // most likely run of chords: changing chord has a small price, less after a pause or on a long note
  const C = ch.length, D: number[][] = [], B: number[][] = []; for (let i = 0; i < n; i++) { D.push([]); B.push([]); const w = Math.min(1.5, 0.4 + dur[i] / unit), pay = i && notes[i].s - notes[i - 1].e > 0.3 ? 0.1 : dur[i] < 0.18 ? 1.6 : 0.5; for (let c = 0; c < C; c++) { let b = -1e9, at = 0; if (i) for (let k = 0; k < C; k++) { const v = D[i - 1][k] - (k === c ? 0 : pay); if (v > b) { b = v; at = k; } } else b = 0; D[i].push(b + S[i][c] * w); B[i].push(at); } }
  const chords = new Array<number>(n); let c = D[n - 1].indexOf(Math.max(...D[n - 1])); for (let i = n - 1; i >= 0; i--) { chords[i] = c; c = B[i][c]; }
  const parts: number[][] = []; for (const part of want) {
    const [lo, hi, like] = RANGE[part]; if (part === 'octave') { parts.push(lead.map(m => m - 12)); continue; } let prev: { m: number; c: number; b: number }[] = []; const T: (typeof prev)[] = [];
    for (let i = 0; i < n; i++) { const pcs = ch[chords[i]].map(x => mod(x + key)), raised = scale === 'minor' && chords[i] === 7, long = Math.min(1, dur[i] / 0.3), now: typeof prev = []; for (let d = lo; d <= hi; d++) { const m = lead[i] + d, pc = mod(m - key), tone = pcs.includes(mod(m)); if (!sc.includes(pc) && !(raised && tone)) continue; const g = Math.abs(d) % 12; let cost = tone ? 0 : 0.35 + 1.9 * long; if (raised && pc === 10) cost += 2; if ([1, 2, 10, 11].includes(g)) cost += 1.4; else if (g === 6) cost += 1.1; else if (g === 5 || g === 7) cost += 0.35; cost += Math.abs(d - like) * 0.12; for (const o of [...others, ...parts]) { const z = Math.abs(o[i] - m); if (z === 0) cost += 3; else if (z < 3) cost += 1.6; }
        let b = 0, best = 1e9; if (!prev.length) best = 0; else prev.forEach((q, k) => { const jump = Math.abs(m - q.m), led = Math.abs(lead[i] - lead[i - 1]), rest = notes[i].s - notes[i - 1].e > 0.4 ? 0.3 : 1, v = q.c + rest * (jump * 0.1 + Math.max(0, jump - Math.max(4, led + 2)) * 0.5 + (led === 0 && jump ? 0.4 : 0) + (led && !jump ? 0.15 : 0)); if (v < best) { best = v; b = k; } }); now.push({ m, c: cost + best, b }); }
      if (!now.length) now.push({ m: lead[i] + like, c: prev.length ? Math.min(...prev.map(q => q.c)) : 0, b: 0 }); T.push(now); prev = now; }
    const out = new Array<number>(n); let k = 0; T[n - 1].forEach((q, j) => { if (q.c < T[n - 1][k].c) k = j; }); for (let i = n - 1; i >= 0; i--) { out[i] = T[i][k].m; k = T[i][k].b; } parts.push(out);
  }
  return { lead, chords, parts, fit: all ? ok / all : 1 };
}
export interface KeyOf { key: number; scale: 'major' | 'minor' }
export interface HarmonyJob { /** a key of its own for each part, in the same order as `parts` */ keys?: KeyOf[]; clips: { ch: Float32Array[]; sr: number; start: number }[]; key: number; scale: 'major' | 'minor'; parts: Part[]; beat: number; backing: { ch: Float32Array[]; sr: number; at: number } | null }
/** Find the sung notes in every clip, plan the harmony over all of them together, then sing each part with the recorded voice. */
export function harmonise(j: HarmonyJob, prog?: (p: number) => void) {
  const found = j.clips.map((c, i) => { const x = toMono(c.ch), t = trackPitch(x, c.sr, 70, 1100, p => prog?.(((i + p) / j.clips.length) * 0.35)); return { t, notes: segmentNotes(t).filter(q => q.e - q.s > 0.05) }; });
  const all = found.flatMap((f, i) => f.notes.map(q => ({ s: q.s + j.clips[i].start, e: q.e + j.clips[i].start, m: q.m }))), fr = j.backing && chromaFrames(j.backing.ch, j.backing.sr), at = j.backing?.at ?? 0;
  const heard = fr ? (s: number, e: number) => { const o = new Float32Array(12); let tot = 0; for (let k = Math.max(0, Math.floor((s - at - 0.1) / fr.hop)); k < Math.min(fr.c.length, Math.max((e - at + 0.1) / fr.hop, (s - at) / fr.hop + 1)); k++) for (let q = 0; q < 12; q++) { o[q] += fr.c[k][q]; tot += fr.c[k][q]; } return tot > 0.5 ? o : null; } : undefined;
  const plan: Plan = { ...planHarmony(all, j.key, j.scale, [], j.beat, 0, heard), parts: [] }; j.parts.forEach((q, i) => { const k = j.keys?.[i] ?? j; plan.parts.push(planHarmony(all, k.key, k.scale, [q], j.beat, 0, heard, plan.parts).parts[0]); }); const out: Float32Array[][][] = []; let base = 0, done = 0; const jobs = j.clips.length * j.parts.length;
  for (let i = 0; i < j.clips.length; i++) { const { t, notes } = found[i], c = j.clips[i], mono = [toMono(c.ch)], per: Float32Array[][] = [];
    for (let v = 0; v < j.parts.length; v++) { const n = t.midi.length, semi = new Float32Array(n), dt = t.hop / t.sr; let k = 0, last = 0;
      for (let f = 0; f < n; f++) { const s = f * dt; while (k < notes.length - 1 && s > (notes[k].e + notes[k + 1].s) / 2) k++; if (!notes.length) break; const q = notes[k], goal = plan.parts[v][base + k], on = t.midi[f] && s >= q.s && s <= q.e && Math.abs(t.midi[f] - q.m) < 1.5, dev = on ? t.midi[f] - q.m : 0; last = on ? goal - q.m - dev * 0.35 : goal - q.m; semi[f] = last; }
      const w = Math.max(1, Math.round(0.022 / dt)), curve = new Float32Array(n); let sum = 0; for (let f = -w; f < n; f++) { if (f + w < n) sum += semi[Math.max(0, f + w)]; if (f - w - 1 >= 0) sum -= semi[f - w - 1]; if (f >= 0) { const a = Math.max(0, f - w), b = Math.min(n - 1, f + w); curve[f] = 2 ** (sum / (b - a + 1) / 12); } }
      per.push(renderRatioCurve(mono, c.sr, curve)); prog?.(0.35 + (0.65 * ++done) / jobs); }
    out.push(per); base += notes.length; }
  return { audio: out, plan, count: all.length };
}
