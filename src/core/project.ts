import { TUNE_DEFAULT } from '../dsp/autotune.ts';
import { SCHEMA, uid, type Clip, type Project, type Track, type TrackType, type Pattern } from './types.ts';
export const COLORS = ['#8fb7ff', '#ff9d8a', '#ffd479', '#8fe0b0', '#c9a6ff', '#7fd8e8', '#ff9fcf', '#c8d67a', '#b8bcc6'];
export const ICONS: Record<TrackType, string> = { audio: 'wave', vocal: 'mic', instrument: 'keys', drum: 'drum', folder: 'folder' };
export function newTrack(type: TrackType, name: string, i = 0): Track {
  return { id: uid(), type, name, color: type === 'folder' ? '#b8bcc6' : COLORS[i % 8], icon: ICONS[type], mute: false, solo: false, vol: 0, pan: 0, parent: null, tune: { ...TUNE_DEFAULT }, fx: [], ...(type === 'instrument' ? { inst: { id: 'grand', attack: 0, release: 30, tone: 100, octave: 0 } } : {}), ...(type === 'drum' ? { kit: 'pop' } : {}) };
}
export function newProject(name = 'Untitled project'): Project {
  const now = Date.now();
  return { schema: SCHEMA, id: uid(), name, desc: '', bpm: 120, sig: [4, 4], key: 0, scale: 'major', tracks: [newTrack('audio', 'Instrumental', 0), newTrack('vocal', 'Lead vocal', 1), newTrack('vocal', 'Vocal 2', 2)], clips: [], assets: {}, patterns: [], master: { vol: 0, fx: [], mastering: { on: false, preset: 'Balanced', p: {} } }, loop: { on: false, a: 0, b: 8 }, created: now, updated: now };
}
export const audioClip = (track: string, assetId: string, name: string, start: number, dur: number, x: Partial<Clip> = {}): Clip => ({ id: uid(), track, kind: 'audio', name, start, dur, assetId, offset: 0, gain: 0, fadeIn: 0, fadeOut: 0, semis: 0, cents: 0, stretch: 1, keep: true, ...x });
export const blankClip = (track: string, kind: 'midi' | 'drum', name: string, start: number, dur: number, x: Partial<Clip> = {}): Clip => ({ id: uid(), track, kind, name, start, dur, offset: 0, gain: 0, fadeIn: 0, fadeOut: 0, semis: 0, cents: 0, stretch: 1, keep: true, ...(kind === 'midi' ? { midi: [] } : {}), ...x });
export const newPattern = (name: string, steps = 16): Pattern => ({ id: uid(), name, steps, div: 4, swing: 0, rows: {} });
export const barSec = (p: { bpm: number; sig: [number, number] }) => (60 / p.bpm) * p.sig[0] * (4 / p.sig[1]);
export const beatSec = (p: { bpm: number }) => 60 / p.bpm;
export const clipEnd = (c: Clip) => c.start + c.dur;
export const projectEnd = (p: Project) => p.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
export const takeOffset = (c: Clip, id: string) => { const cur = c.takes?.find(t => t.id === c.take), n = c.takes?.find(t => t.id === id); return n ? c.offset - (cur?.delta ?? 0) + n.delta : c.offset; };
/** Which tracks are heard, honouring folders. */
export function audible(p: Project): Set<string> {
  const by = new Map(p.tracks.map(t => [t.id, t])), up = (t: Track) => { const o: Track[] = []; let q = t.parent ? by.get(t.parent) : undefined, g = 0; while (q && g++ < 60) { o.push(q); q = q.parent ? by.get(q.parent) : undefined; } return o; }, any = p.tracks.some(t => t.solo), out = new Set<string>();
  const soloed = new Set<string>(); for (const t of p.tracks) if (t.solo) { soloed.add(t.id); up(t).forEach(q => soloed.add(q.id)); }
  for (const t of p.tracks) { const u = up(t); if (t.mute || u.some(q => q.mute)) continue; if (any && !soloed.has(t.id) && !u.some(q => q.solo)) continue; out.add(t.id); } return out;
}
/** Bring any older save up to the current shape, so updating the app never strands a project. */
export function migrate(raw: any): Project {
  const d = newProject(raw?.name ?? 'Recovered project'), p: Project = { ...d, ...raw, master: { ...d.master, ...raw?.master, mastering: { ...d.master.mastering, ...raw?.master?.mastering } }, loop: { ...d.loop, ...raw?.loop } };
  if ((raw?.schema ?? 0) > SCHEMA) throw new Error('This project was saved by a newer version of SoundPop. Refresh the page to update, then open it again.');
  p.tracks = (raw?.tracks ?? d.tracks).map((t: any) => ({ ...newTrack(t.type ?? 'audio', t.name ?? 'Track'), ...t, tune: { ...TUNE_DEFAULT, ...t.tune }, fx: (t.fx ?? []).map((f: any) => ({ ...f, id: f.id ?? uid(), p: { ...f.p } })) }));
  p.clips = (raw?.clips ?? []).map((c: any) => ({ ...audioClip('', '', '', 0, 1), assetId: undefined, ...c })); p.patterns = raw?.patterns ?? []; p.assets = raw?.assets ?? {}; p.schema = SCHEMA; return p;
}
/** Remove [a,b] from every clip on a track. Returns the audio that was there so it can live on as a take. */
export function carve(clips: Clip[], track: string, a: number, b: number): { clips: Clip[]; cut: Clip[] } {
  const out: Clip[] = [], cut: Clip[] = []; for (const c of clips) {
    if (c.track !== track || c.start >= b - 1e-4 || clipEnd(c) <= a + 1e-4) { out.push(c); continue; }
    const s = Math.max(a, c.start), e = Math.min(b, clipEnd(c)); cut.push(slice(c, s, e)); if (c.start < a - 1e-3) out.push({ ...slice(c, c.start, a), id: c.id }); if (clipEnd(c) > b + 1e-3) out.push(slice(c, b, clipEnd(c)));
  } return { clips: out, cut };
}
/** A copy of a clip limited to timeline span [s,e]. */
export function slice(c: Clip, s: number, e: number): Clip {
  const d = s - c.start, n: Clip = { ...c, id: uid(), start: s, dur: e - s, fadeIn: d > 1e-4 ? 0 : Math.min(c.fadeIn, e - s), fadeOut: clipEnd(c) - e > 1e-4 ? 0 : Math.min(c.fadeOut, e - s) };
  n.offset = c.offset + d; return n;
}
export const splitClip = (c: Clip, at: number): [Clip, Clip] => [{ ...slice(c, c.start, at), id: c.id }, slice(c, at, clipEnd(c))];
