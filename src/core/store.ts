import { useRef, useSyncExternalStore } from 'react';
import { produce, setAutoFreeze } from 'immer';
import type { Project } from './types.ts';
setAutoFreeze(false);
export class Store<T extends object> {
  private subs = new Set<(s: T, prev: T) => void>(); constructor(public s: T) {}
  set(p: Partial<T> | ((s: T) => Partial<T>)) { const prev = this.s; this.s = { ...prev, ...(typeof p === 'function' ? p(prev) : p) }; for (const f of [...this.subs]) f(this.s, prev); }
  on(f: (s: T, prev: T) => void) { this.subs.add(f); return () => { this.subs.delete(f); }; }
}
const same = (a: any, b: any) => a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]));
export function useStore<T extends object, R>(st: Store<T>, sel: (s: T) => R): R {
  const r = useRef<{ v: R } | null>(null); return useSyncExternalStore(f => st.on(f), () => { const v = sel(st.s); if (r.current && same(r.current.v, v)) return r.current.v; r.current = { v }; return v; });
}
export type Panel = null | 'tune' | 'fx' | 'presets' | 'inst' | 'samples' | 'master' | 'tools' | 'takes' | 'settings' | 'project' | 'lyrics' | 'help' | 'share' | 'versions' | 'export';
export interface UI { /** tracks chosen together, to change them all at once */ picked: string[]; /** volume and pan lines are showing */ lines: boolean; lineOf: Record<string, 'vol' | 'pan'>;
  sel: string[]; track: string | null; panel: Panel; editor: null | 'piano' | 'drum' | 'pitch' | 'viz'; editClip: string | null; pps: number; scrollX: number; scrollY: number; snap: boolean; grid: number; range: { a: number; b: number } | null; tool: 'select' | 'range' | 'split';
  playing: boolean; recording: boolean; counting: boolean; pos: number; keyboard: boolean; busy: Record<string, string>; save: 'saved' | 'saving' | 'local' | 'offline' | 'error' | 'conflict'; fxOpen: string | null; meters: boolean;
}
/** What was clicked last, so Delete and Backspace know what is meant. */
export const aim = { on: 'clip' as 'clip' | 'track' };
export const followPlayhead = { on: true };
export const uiInit: UI = { picked: [], lines: false, lineOf: {}, sel: [], track: null, panel: null, editor: null, editClip: null, pps: 60, scrollX: 0, scrollY: 0, snap: true, grid: 0.25, range: null, tool: 'select', playing: false, recording: false, counting: false, pos: 0, keyboard: false, busy: {}, save: 'saved', fxOpen: null, meters: true };
export const ui = new Store<UI>({ ...uiInit });
interface PS { p: Project; rev: number; undo: { label: string; p: Project }[]; redo: { label: string; p: Project }[] }
export const proj = new Store<PS>({ p: null as any, rev: 0, undo: [], redo: [] });
let lastKey = '', lastAt = 0;
export const P = () => proj.s.p;
/** Lets an open preview deal with a change first. Returns true when it took care of the change itself. */
export const guard: { edit: null | ((label: string, fn: (d: Project) => void) => boolean) } = { edit: null };
export const applyTo = (p: Project, fn: (d: Project) => void) => thaw(p, produce(p, d => { fn(d); d.updated = Date.now(); }));
/** The single way to change a project. Edits sharing a merge key inside 900 ms collapse into one undo step. */
export function edit(label: string, fn: (d: Project) => void, merge = '') {
  if (guard.edit?.(label, fn)) return; const cur = proj.s.p, next = thaw(cur, produce(cur, d => { fn(d); d.updated = Date.now(); })); if (next === cur) return;
  const now = Date.now(), join = merge && merge === lastKey && now - lastAt < 900; lastKey = merge; lastAt = now;
  proj.set(s => ({ p: next, rev: s.rev + 1, undo: join ? s.undo : [...s.undo.slice(-199), { label, p: cur }], redo: [] }));
}
/** A frozen track is a recording of its old self. If its clips or sound change, go back to live so the edit is heard. */
export const thawed: { tell: null | ((names: string[]) => void) } = { tell: null };
function thaw(a: Project, b: Project): Project {
  if (!b.tracks.some(t => t.frozen)) return b; const names: string[] = [], of = (p: Project, id: string) => p.clips.filter(c => c.track === id), tracks = b.tracks.map(t => { const o = a.tracks.find(x => x.id === t.id); if (!t.frozen || !o?.frozen || o.frozen !== t.frozen) return t; const x = of(a, t.id), y = of(b, t.id); if (o.fx === t.fx && o.tune === t.tune && o.inst === t.inst && o.kit === t.kit && x.length === y.length && x.every((c, i) => c === y[i])) return t; names.push(t.name); return { ...t, frozen: null }; }); if (!names.length) return b; setTimeout(() => thawed.tell?.(names), 0); return { ...b, tracks };
}
export const breakMerge = () => { lastKey = ''; };
export function undo() { const { undo: u, redo, p } = proj.s; if (!u.length) return; const l = u[u.length - 1]; lastKey = ''; proj.set(s => ({ p: { ...l.p, updated: Date.now() }, rev: s.rev + 1, undo: u.slice(0, -1), redo: [...redo, { label: l.label, p }] })); }
export function redo() { const { undo: u, redo: r, p } = proj.s; if (!r.length) return; const l = r[r.length - 1]; lastKey = ''; proj.set(s => ({ p: { ...l.p, updated: Date.now() }, rev: s.rev + 1, redo: r.slice(0, -1), undo: [...u, { label: l.label, p }] })); }
export function loadProject(p: Project) { lastKey = ''; proj.set({ p, rev: 0, undo: [], redo: [] }); ui.set({ ...uiInit, snap: ui.s.snap, grid: ui.s.grid, meters: ui.s.meters, track: p.tracks.find(t => t.type === 'vocal')?.id ?? p.tracks[0]?.id ?? null }); }
export const busy = (k: string, m: string | null) => ui.set(s => { const b = { ...s.busy }; if (m) b[k] = m; else delete b[k]; return { busy: b }; });
/** Device-level settings. */
export interface Settings { theme: 'dark' | 'light'; compact: boolean; countIn: number; metronome: boolean; metVol: number; metSound: string; mic: string; monitor: boolean; /** ask the browser for its smallest sound buffer */ fast: boolean; /** prepare heavy effects in the background */ ahead: boolean; /** lyric text size */ lyricPx: number; latencyMs: number; /** measured round trip for one microphone; replaces the browser's estimate */ measured: { mic: string; ms: number } | null; loopRec: boolean; punch: boolean; lowPower: boolean; favs: string[] }
const dflt: Settings = { theme: 'dark', compact: false, countIn: 4, metronome: false, metVol: 70, metSound: 'Click', mic: '', monitor: false, fast: true, ahead: true, lyricPx: 18, latencyMs: 0, measured: null, loopRec: false, punch: false, lowPower: false, favs: [] };
const read = () => { try { return { ...dflt, ...JSON.parse(localStorage.getItem('soundpop.settings') || '{}') }; } catch { return dflt; } };
export const cfg = new Store<Settings>(read());
cfg.on(s => { try { localStorage.setItem('soundpop.settings', JSON.stringify(s)); } catch { /* storage unavailable */ } });
