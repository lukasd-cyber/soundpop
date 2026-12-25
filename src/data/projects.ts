/** Local-first project storage. The device copy is always written first; the cloud layer mirrors it. */
import { migrate, newProject, projectEnd } from '../core/project.ts';
import { proj, P, loadProject, Store, ui } from '../core/store.ts';
import { uid, type Project } from '../core/types.ts';
import { assets, decode } from '../audio/assets.ts';
import { zip, unzip } from '../audio/render.ts';
import { toast } from '../ui/toast.ts';
import { db, askPersist } from './db.ts';
export interface Rec { id: string; data: Project; owner: string | null; rev: number; dirty: boolean; role: 'owner' | 'editor'; deleted?: number; opened: number }
export interface Version { id: string; pid: string; at: number; label: string; data: Project }
export interface CloudHooks { user: () => string | null; push: (id: string) => void; delta?: () => void }
export const cloudHooks: { h: CloudHooks | null } = { h: null };
export const library = new Store<{ list: Rec[]; ready: boolean }>({ list: [], ready: false });
const mine = (r: Rec) => !r.owner || r.owner === '' || r.owner === cloudHooks.h?.user();
export async function refresh() { const l = (await db.all<Rec>('projects')).filter(mine).sort((a, b) => b.data.updated - a.data.updated); library.set({ list: l, ready: true }); }
export const getRec = (id: string) => db.get<Rec>('projects', id);
export async function putRec(r: Rec) { await db.put('projects', r.id, r); await refresh(); }
let cur: Rec | null = null, t: any = 0, lastV = 0, saving: Promise<void> = Promise.resolve(), lockEnd: (() => void) | null = null;
export const current = () => cur;
export async function createProject(name: string, folder?: string): Promise<string> { const p = newProject(name); if (folder) p.folder = folder; const u = cloudHooks.h?.user() ?? null; await putRec({ id: p.id, data: p, owner: u, rev: 0, dirty: true, role: 'owner', opened: Date.now() }); if (u) cloudHooks.h!.push(p.id); void askPersist(); return p.id; }
export async function openProject(id: string) {
  await flush(); const r = await getRec(id); if (!r) throw new Error('That project is not on this device. Sign in to load it from your account.'); const p = migrate(r.data); cur = { ...r, opened: Date.now() }; proj.s.p = null as any; loadProject(p); assets.trim(); ui.set({ save: r.owner && !r.dirty ? 'saved' : 'local' }); lastV = Date.now(); await db.put('projects', id, cur); void snapshot('Opened', p);
  for (const a of Object.keys(p.assets)) if (p.clips.some(c => c.assetId === a)) assets.load(a).catch(() => {}); lockEnd?.(); lockEnd = null;
  if (navigator.locks) navigator.locks.request('soundpop-' + id, { ifAvailable: true }, l => { if (!l) { toast('This project is also open in another tab. Close one of them so edits do not overwrite each other.', 'error', undefined, 12000); return; } return new Promise<void>(ok => { lockEnd = ok; }); }).catch(() => {});
}
export async function closeProject() { await flush(); const had = cur; cur = null; lockEnd?.(); lockEnd = null; proj.s = { p: null as any, rev: 0, undo: [], redo: [] }; if (had?.owner) cloudHooks.h?.push(had.id); await refresh(); }
export const setCur = (r: Rec) => { cur = r; };
async function write() { if (!cur || !P() || P().id !== cur.id) return; clearTimeout(t); t = 0; const r: Rec = { ...cur, data: P(), dirty: true }; cur = r; await db.put('projects', r.id, r); if (Date.now() - lastV > 150000) { lastV = Date.now(); await snapshot(proj.s.undo[proj.s.undo.length - 1]?.label ?? 'Edit', r.data); } if (r.owner && cloudHooks.h?.user()) cloudHooks.h.push(r.id); else ui.set({ save: 'local' }); }
export function flush() { if (t) saving = saving.then(write).catch(e => { ui.set({ save: 'error' }); toast(e.message, 'error'); }); return saving; }
proj.on((s, prev) => { if (!s.p || !cur || s.p === prev.p || s.rev === 0 || s.p.id !== cur.id) return; ui.set({ save: 'saving' }); clearTimeout(t); t = setTimeout(() => flush(), 600); });
if (typeof window !== 'undefined') { addEventListener('pagehide', () => { void flush(); }); document.addEventListener('visibilitychange', () => { if (document.hidden) void flush(); }); }
// version history
export async function snapshot(label: string, p = P()) { const all = (await versions(p.id)); if (all[0] && all[0].data.updated === p.updated) return; const v: Version = { id: `${p.id}:${Date.now()}`, pid: p.id, at: Date.now(), label, data: p }; await db.put('versions', v.id, v); for (const o of all.slice(39)) await db.del('versions', o.id); }
export async function versions(pid: string): Promise<Version[]> { return (await db.all<Version>('versions')).filter(v => v.pid === pid).sort((a, b) => b.at - a.at); }
export async function restoreVersion(v: Version) { await snapshot('Before restoring'); const p = migrate(v.data); proj.set(s => ({ p: { ...p, updated: Date.now() }, rev: s.rev + 1, undo: [...s.undo, { label: 'Restore version', p: s.p }], redo: [] })); await flush(); }
// dashboard operations
export async function patchProject(id: string, f: (p: Project) => Project) { const r = await getRec(id); if (!r) return; await putRec({ ...r, data: { ...f(r.data), updated: Date.now() }, dirty: true }); if (r.owner) cloudHooks.h?.push(id); }
export async function trash(id: string, on: boolean) { const r = await getRec(id); if (!r) return; await putRec({ ...r, deleted: on ? Date.now() : undefined, dirty: true }); if (r.owner) cloudHooks.h?.push(id); }
export async function duplicate(id: string) { const r = await getRec(id); if (!r) return; const p = { ...r.data, id: uid(), name: r.data.name + ' copy', created: Date.now(), updated: Date.now() }; const u = cloudHooks.h?.user() ?? null; await putRec({ ...r, id: p.id, data: p, owner: u, rev: 0, dirty: true, role: 'owner', deleted: undefined }); if (u) cloudHooks.h!.push(p.id); return p.id; }
export async function forget(id: string) { await db.del('projects', id); for (const v of await versions(id)) await db.del('versions', v.id); await gc(); await refresh(); }
/** Free audio that no project, version or sample still points at. */
async function gc() { const keep = new Set<string>(), mark = (p: Project) => { Object.keys(p.assets ?? {}).forEach(k => keep.add(k)); }; for (const r of await db.all<Rec>('projects')) mark(r.data); for (const v of await db.all<Version>('versions')) mark(v.data); for (const s of await db.all<any>('samples')) if (s.assetId) keep.add(s.assetId); if (P()) mark(P()); for (const k of await db.keys('assets')) if (!keep.has(k)) await db.del('assets', k); }
// backups
export async function backup(p: Project): Promise<Blob> { const f: { name: string; data: Blob }[] = [{ name: 'project.json', data: new Blob([JSON.stringify(p)], { type: 'application/json' }) }]; for (const a of Object.values(p.assets)) { await assets.load(a.id).catch(() => {}); const b = (await db.get('assets', a.id))?.blob; if (b) f.push({ name: 'audio/' + a.id, data: b }); else throw new Error(`"${a.name}" is not on this device, so the backup would be incomplete. Connect to the internet and try again.`); } return zip(f); }
export async function importBackup(f: Blob): Promise<string> {
  const z = await unzip(f), j = z.get('project.json'); if (!j) throw new Error('This is not a SoundPop backup file.'); const p = migrate(JSON.parse(await j.text())), map = new Map<string, string>(); for (const a of Object.values(p.assets)) { const b = z.get('audio/' + a.id); if (!b) continue; const id = uid(); map.set(a.id, id); await db.put('assets', id, { id, blob: new Blob([b], { type: a.mime }), name: a.name, at: Date.now() }); }
  const s = JSON.stringify({ ...p, id: uid(), name: p.name, updated: Date.now() }).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, m => map.get(m) ?? m), n: Project = JSON.parse(s), u = cloudHooks.h?.user() ?? null; await putRec({ id: n.id, data: n, owner: u, rev: 0, dirty: true, role: 'owner', opened: Date.now() }); if (u) cloudHooks.h!.push(n.id); return n.id;
}
// crash recovery
export interface Lost { id: string; project: string; name: string; track: string; a: number; sr: number; lead: number; at: number; keys: string[] }
export async function lostRecordings(pid?: string): Promise<Lost[]> { const m = new Map<string, Lost>(); for (const k of (await db.keys('rec')).sort()) { const id = k.split(':')[0]; if (m.has(id)) { const l = m.get(id)!; l.keys.push(k); l.at = (await db.get('rec', k))?.at ?? l.at; continue; } const r = await db.get('rec', k); if (r && (!pid || r.project === pid)) m.set(id, { ...r, keys: [k] }); } return [...m.values()].filter(x => Date.now() - x.at > 5000); }
export async function recoverRecording(l: Lost) { const parts: Float32Array[] = []; for (const k of l.keys) parts.push((await db.get('rec', k)).d); const { join } = await import('../audio/engine.ts'), x = join(parts), a = await assets.addPcm([x], l.sr, 'Recovered recording', 'rec'), { edit } = await import('../core/store.ts'), { audioClip, newTrack } = await import('../core/project.ts'); edit('Recover recording', d => { d.assets[a.id] = a; const t = newTrack('vocal', 'Recovered', d.tracks.length); if (d.tracks.length < 60) d.tracks.push(t); const lead = Math.max(0, Math.min(l.lead, a.dur - 0.05)); d.clips.push(audioClip(d.tracks.length < 61 ? t.id : l.track, a.id, a.name, l.a, a.dur - lead, { offset: lead })); }); await discardRecording(l); }
export async function discardRecording(l: Lost) { for (const k of l.keys) await db.del('rec', k); }
export { projectEnd, decode };
