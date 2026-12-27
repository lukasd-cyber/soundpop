/** A preset packed into a link. Everything is in the link itself, so nothing is uploaded, no account is needed and it never expires.
 *  Links come from other people, so nothing in one is trusted: only effects and settings SoundPop knows get through, within their normal range. */
import { FXMAP, mkFx } from '../audio/fx.ts';
import { RANGES, TUNE_DEFAULT, type TuneParams } from '../dsp/autotune.ts';
import { uid, type FxInst, type Preset } from '../core/types.ts';
import { presets, putPreset } from './presets.ts';
const LIVE = 'https://lukasd-cyber.github.io/soundpop/', MAX = 16000, MAXFX = 40;
const base = () => (import.meta.env?.VITE_LOCAL_ONLY || !/^https?:$/.test(location.protocol) ? LIVE : location.origin + location.pathname);
const pipe = async (b: Uint8Array, s: any, cap = 400000) => { const r = (new Blob([b as Uint8Array<ArrayBuffer>]).stream().pipeThrough(s) as ReadableStream<Uint8Array>).getReader(), out: Uint8Array[] = []; let n = 0; for (;;) { const { done, value } = await r.read(); if (done) break; n += value.length; if (n > cap) { void r.cancel(); throw new Error('too big'); } out.push(value); } const o = new Uint8Array(n); let k = 0; for (const x of out) { o.set(x, k); k += x.length; } return o; };
const to64 = (b: Uint8Array) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }, from64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const short = (v: number) => +v.toPrecision(5);
/** Only the name, a description you wrote, the effects and AutoTune go in. No account, project or audio. */
export async function packPreset(p: Preset): Promise<string> {
  const d = { v: 1, n: p.name.slice(0, 60), ...(p.desc && !p.from ? { d: p.desc.slice(0, 160) } : {}), x: p.fx.map(f => [f.type, f.on ? 1 : 0, Object.fromEntries((FXMAP.get(f.type)?.params ?? []).filter(q => f.p[q.k] !== undefined).map(q => [q.k, short(f.p[q.k])]))]), ...(p.tune ? { t: { ...p.tune, live: undefined } } : {}) };
  return `${base()}#preset-${to64(await pipe(new TextEncoder().encode(JSON.stringify(d)), new CompressionStream('deflate-raw')))}`;
}
export const packed = (text: string): string[] => [...new Set([...text.matchAll(/#preset-([\w-]{8,})/g)].map(m => m[1]))];
const num = (v: any, a: number, b: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d), text = (v: any, n: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '').trim().slice(0, n) : '');
export async function unpackPreset(code: string): Promise<{ preset: Preset; missed: number }> {
  let d: any; try { if (code.length > MAX) throw 0; d = JSON.parse(new TextDecoder().decode(await pipe(from64(code), new DecompressionStream('deflate-raw')))); } catch { throw new Error('This preset link is broken or was cut short. Copy the whole link again.'); }
  if (!d || typeof d !== 'object' || !Array.isArray(d.x)) throw new Error('This link does not hold a preset.'); if (d.v !== 1) throw new Error('This preset was made with a newer SoundPop. Refresh the page and try again.');
  let missed = 0; const fx: FxInst[] = []; for (const e of d.x.slice(0, MAXFX)) { const F = Array.isArray(e) && typeof e[0] === 'string' ? FXMAP.get(e[0]) : undefined; if (!F) { missed++; continue; } const q = e[2] && typeof e[2] === 'object' ? e[2] : {}, p: Record<string, number> = {}; for (const x of F.params) if (Object.hasOwn(q, x.k)) p[x.k] = x.opts ? Math.round(num(q[x.k], 0, x.opts.length - 1, x.d)) : num(q[x.k], x.min, x.max, x.d); fx.push({ ...mkFx(e[0], p), on: e[1] !== 0 }); }
  if (!fx.length && !d.t) throw new Error('This preset has no effects SoundPop can use.'); const t = d.t && typeof d.t === 'object' ? d.t : null, T = TUNE_DEFAULT, tune: TuneParams | undefined = t ? { ...T, on: true, strength: num(t.strength, 0, 100, T.strength), retune: num(t.retune, 0, 400, T.retune), humanize: num(t.humanize, 0, 100, T.humanize), glide: num(t.glide, 0, 400, T.glide), flex: num(t.flex, 0, 100, T.flex), vibrato: num(t.vibrato, 0, 200, T.vibrato), formant: num(t.formant, -12, 12, T.formant), mix: num(t.mix, 0, 100, T.mix), keepFormant: t.keepFormant !== false, range: typeof t.range === 'string' && Object.hasOwn(RANGES, t.range) ? t.range : T.range, preset: text(t.preset, 30) || 'Custom' } : undefined;
  return { preset: { id: uid(), name: text(d.n, 60) || 'Shared preset', desc: text(d.d, 160) || 'From a SoundPop link', fx, ...(tune ? { tune } : {}) }, missed };
}
const face = (p: Preset) => JSON.stringify([p.name, p.fx.map(f => [f.type, f.on, Object.entries(f.p).map(([k, v]) => [k, short(v)]).sort()]), p.tune ? [p.tune.strength, p.tune.retune, p.tune.formant, p.tune.mix] : 0]);
/** Save it, unless the very same preset is already there. */
export async function importPacked(code: string): Promise<{ preset: Preset; had: boolean; missed: number }> { const { preset, missed } = await unpackPreset(code), f = face(preset), had = presets.s.list.find(p => face(p) === f); if (had) return { preset: had, had: true, missed }; await putPreset(preset); return { preset, had: false, missed }; }
