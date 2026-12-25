import { barSec, blankClip, newProject, newTrack } from '../core/project.ts';
import { mkFx } from '../audio/fx.ts';
import { uid, type Project } from '../core/types.ts';
import { loopProject, LOOPS } from './loops.ts';
import { putRec } from './projects.ts';
import { cloudHooks } from './projects.ts';
/** A short instrumental made from the built-in instruments, with an empty vocal track ready to record on. */
export function demoProject(): Project {
  const p = newProject('Demo: Paper Lanterns'); p.bpm = 104; p.key = 9; p.scale = 'minor'; p.desc = 'A 16-bar backing track in A minor. Record something over it.'; const bar = barSec(p), T = (id: string, at: [number, number][], name: string, x: any = {}) => { const l = LOOPS.find(l => l.name === id)!, q = loopProject(l, p), t = { ...q.tracks[0], id: uid(), name, ...x }; p.tracks.push(t); let pid: string | undefined; if (q.patterns[0]) { pid = q.patterns[0].id; q.patterns[0].name = name; p.patterns.push(q.patterns[0]); } for (const [s, n] of at) for (let b = s; b < s + n; b += q.patterns[0] ? n : l.bars) p.clips.push({ ...blankClip(t.id, q.patterns[0] ? 'drum' : 'midi', name, b * bar, (q.patterns[0] ? n : l.bars) * bar), ...(pid ? { pattern: pid } : { midi: q.clips[0].midi!.map(m => ({ ...m, id: uid() })) }) }); };
  p.tracks = [{ ...newTrack('vocal', 'Lead vocal', 1), fx: [mkFx('eq', { f0: 95, g2: -2, g4: 2, g5: 2 }), mkFx('comp'), mkFx('reverb', { mix: 14 })] }]; const C = ['#ffd479', '#8fb7ff', '#c9a6ff', '#8fe0b0', '#ff9fcf'];
  T('K-pop drive', [[4, 12]], 'Drums', { color: C[0], vol: -6 }); T('Sub groove', [[4, 12]], 'Bass', { color: C[3], vol: -7 }); T('Emotional piano chords', [[0, 16]], 'Piano', { color: C[1], vol: -10 }); T('Warm pad bed', [[8, 8]], 'Pad', { color: C[2], vol: -15 }); T('Pluck arpeggio', [[8, 8]], 'Pluck', { color: C[4], vol: -14, pan: 0.25 });
  // the bass line follows the same four chords as the piano
  const bass = p.tracks.find(t => t.name === 'Bass')!, roots = [45, 40, 41, 38]; p.clips.filter(c => c.track === bass.id).forEach((c, i) => { const r = [roots[(i * 2) % 4], roots[(i * 2 + 1) % 4]]; c.midi = r.flatMap((n, b) => [[0, 1.4], [2, 0.4], [2.5, 0.9]].map(([s, l]) => ({ id: uid(), p: n - 12, s: b * 4 + s, l, v: 100 }))); });
  const prog = [[57, 60, 64], [52, 55, 59], [53, 57, 60], [50, 53, 57]]; for (const nm of ['Piano', 'Pad']) { const t = p.tracks.find(t => t.name === nm)!; for (const c of p.clips.filter(c => c.track === t.id)) c.midi = prog.flatMap((ch, b) => [...ch, ch[0] + 12].map(n => ({ id: uid(), p: n, s: b * 4, l: 3.9, v: 78 }))); } { const t = p.tracks.find(t => t.name === 'Pluck')!; for (const c of p.clips.filter(c => c.track === t.id)) c.midi = prog.flatMap((ch, b) => [0, 1, 2, 3, 2, 1, 2, 3].map((k, i) => ({ id: uid(), p: (k === 3 ? ch[0] + 12 : ch[k]) + 12, s: b * 4 + i * 0.5, l: 0.45, v: i % 4 ? 78 : 98 }))); }
  p.loop = { on: false, a: bar * 4, b: bar * 8 }; return p;
}
export async function openDemo() { const p = demoProject(), u = cloudHooks.h?.user() ?? null; await putRec({ id: p.id, data: p, owner: u, rev: 0, dirty: true, role: 'owner', opened: Date.now() }); return p.id; }
