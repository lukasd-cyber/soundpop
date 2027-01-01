/** Works out each heavy track's effects in the background, so playback only has to play the finished sound.
 *  Nothing in the project changes: this is kept in memory, and thrown away as soon as the track is edited. */
import { audible, clipEnd } from '../core/project.ts';
import { cfg, P, Store } from '../core/store.ts';
import type { FxInst, Project, Track } from '../core/types.ts';
import { followsTempo } from './fx.ts';
import type { Ahead } from './graph.ts';
import { renderTrack } from './render.ts';
/** Rough share of one processor core each effect needs while playing, measured in Chrome. */
const COST: Record<string, number> = { reverb: 3.7, studioverb: 2.6, hybridverb: 3.2, places: 3.2, spring: 4.2, vocalverb: 2.4, shimmer: 3.6, doubler: 4.1, phaser: 1.6, sweepphaser: 1.1, multicomp: 1.6, pitch: 2.1, formant: 2.1, vocoder: 2, harmony: 2.2, denoise: 1.9, radio: 3, oneknob: 1.6, chorus: 0.8, flanger: 0.8, compander: 0.9, eq3: 0.2, gain: 0, hp: 0.1, lp: 0.1, tone: 0.1 }, TUNE = 2.9, LIGHT = 5;
export const fxCost = (f: FxInst) => (f.on ? (COST[f.type] ?? 0.5) + (f.type === 'formant' ? (f.p.throat || f.p.mouth || f.p.reso || f.p.breath ? 3 : 0) + (f.p.spread ? 2 : 0) : 0) : 0);
export const trackCost = (t: Track) => (t.frozen || t.type === 'folder' ? 0 : (t.tune.on && t.type !== 'drum' ? TUNE : 0) + t.fx.reduce((s, f) => s + fxCost(f), 0));
export const aheadInfo = new Store<{ ready: number; todo: number }>({ ready: 0, todo: 0 });
/** These keep time by themselves while playing, so they are not rebuilt for a new tempo, but finished sound has to be. */
const BEAT = new Set(['gater', 'stutter', 'glitch', 'tapestop', 'reverse', 'formant']);
const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);
/** Everything the finished sound depends on. The project never changes in place, so comparing these one by one is enough. Volume, pan and lines come later and are left out. */
function keyOf(p: Project, t: Track): unknown[] { const cl = p.clips.filter(c => c.track === t.id), notes = cl.some(c => c.kind !== 'audio'); return [t.fx, t.tune.on ? t.tune : 0, t.inst, t.kit, notes || t.fx.some(f => followsTempo(f) || BEAT.has(f.type)) ? p.bpm : 0, notes ? p.sig : 0, ...cl, ...(t.type === 'drum' ? cl.map(c => p.patterns.find(q => q.id === c.pattern)) : [])]; }
class Kitchen {
  private map = new Map<string, Ahead>(); private job: { id: string; key: unknown[]; stop: AbortController } | null = null; private timer: any = 0; private project = ''; private no = new Map<string, unknown[]>();
  /** tracks that must stay live right now, and whether it is a bad moment to work */ hot: (t: Track) => boolean = () => false; busy: () => boolean = () => false; ready: () => void = () => {};
  get(p: Project, t: Track): Ahead | null { if (!cfg.s.ahead || t.frozen) return null; const a = this.map.get(t.id); return a && same(a.key, keyOf(p, t)) ? a : null; }
  private limit() { return Math.min(8, Math.max(2, (navigator as any).deviceMemory || 4)) * 1e8; }
  private next(p: Project): Track | null {
    const on = audible(p), L = p.tracks.filter(t => on.has(t.id) && trackCost(t) > 0 && p.clips.some(c => c.track === t.id && !c.muted)), live = L.filter(t => !this.get(p, t)); let load = live.reduce((s, t) => s + trackCost(t), 0); aheadInfo.set({ ready: L.length - live.length, todo: load > LIGHT ? live.length : 0 }); if (load <= LIGHT) return null;
    let used = 0; this.map.forEach(a => (used += a.bytes)); if (used > this.limit()) return null; return live.filter(t => !this.hot(t) && trackCost(t) >= 0.4 && !(this.no.has(t.id) && same(this.no.get(t.id)!, keyOf(p, t)))).sort((a, b) => trackCost(b) - trackCost(a))[0] ?? null;
  }
  /** Something changed: drop what no longer fits and look again once things settle. */
  poke(wait = 1200) {
    const p = P(); if (!p) return; if (p.id !== this.project) { this.project = p.id; this.map.clear(); this.no.clear(); this.job?.stop.abort(); this.job = null; } const ids = new Map(p.tracks.map(t => [t.id, t])); for (const id of this.map.keys()) if (!ids.has(id)) this.map.delete(id);
    if (this.job) { const t = ids.get(this.job.id); if (!t || !same(this.job.key, keyOf(p, t))) { this.job.stop.abort(); this.job = null; } } clearTimeout(this.timer); if (cfg.s.ahead) this.timer = setTimeout(() => void this.work(), wait); else { this.map.clear(); aheadInfo.set({ ready: 0, todo: 0 }); }
  }
  private async work() {
    if (this.job) return; if (this.busy()) return void (this.timer = setTimeout(() => void this.work(), 2000)); const p = P(), t = p && this.next(p); if (!t) return; const key = keyOf(p, t), job = (this.job = { id: t.id, key, stop: new AbortController() });
    try {
      const cl = p.clips.filter(c => c.track === t.id && !c.muted).sort((a, b) => a.start - b.start), spans: [number, number][] = []; for (const c of cl) { const z = spans[spans.length - 1]; if (z && c.start - z[1] < 3) z[1] = Math.max(z[1], clipEnd(c)); else spans.push([c.start, clipEnd(c)]); }
      const parts: Ahead['parts'] = []; let bytes = 0; for (const [a, b] of spans) { const r = await renderTrack(p, t, { a, b, signal: job.stop.signal }), q = trim(r.ch, r.sr); if (q) { parts.push({ at: a + q.from, buf: q.buf }); bytes += q.buf.length * q.buf.numberOfChannels * 4; } } if (job.stop.signal.aborted) return; for (const [id, a] of this.map) { const x = p.tracks.find(y => y.id === id); if (!x || !same(a.key, keyOf(p, x))) this.map.delete(id); } this.map.set(t.id, { parts, key, bytes }); this.ready();
    } catch { if (!job.stop.signal.aborted) this.no.set(t.id, key); } finally { if (this.job === job) this.job = null; clearTimeout(this.timer); this.timer = setTimeout(() => void this.work(), 60); }
  }
}
/** Cut silence off both ends, and keep one channel when both are the same. */
function trim(ch: Float32Array[], sr: number): { from: number; buf: AudioBuffer } | null { const [l, r] = ch, q = 3e-6; let a = 0, b = l.length; while (a < b && Math.abs(l[a]) < q && Math.abs(r[a]) < q) a++; while (b > a && Math.abs(l[b - 1]) < q && Math.abs(r[b - 1]) < q) b--; if (b - a < 2) return null; let mono = true; for (let i = a; i < b; i++) if (l[i] !== r[i]) { mono = false; break; } const buf = new AudioBuffer({ numberOfChannels: mono ? 1 : 2, length: b - a, sampleRate: sr }); buf.copyToChannel(l.subarray(a, b) as Float32Array<ArrayBuffer>, 0); if (!mono) buf.copyToChannel(r.subarray(a, b) as Float32Array<ArrayBuffer>, 1); return { from: a / sr, buf }; }
export const kitchen = new Kitchen();
