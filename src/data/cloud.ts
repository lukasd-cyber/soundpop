/** Optional account layer on Supabase. When no project is configured the app runs entirely on the device and hides account features. */
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { migrate } from '../core/project.ts';
import { P, proj, Store, ui, loadProject } from '../core/store.ts';
import { uid, type Preset, type Project } from '../core/types.ts';
import { remote } from '../audio/assets.ts';
import { toast } from '../ui/toast.ts';
import { db } from './db.ts';
import { cloudHooks, current, flush, getRec, putRec, refresh, setCur, snapshot, type Rec } from './projects.ts';
import { loadPresets, presetSync, putPreset } from './presets.ts';
const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined, KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
export const configured = !!(URL_ && KEY); export const MAX_CLOUD_FILE = 50 * 1024 * 1024;
export const auth = new Store<{ user: User | null; ready: boolean; recovering: boolean; invites: { project_id: string; name: string; from: string }[] }>({ user: null, ready: !configured, recovering: false, invites: [] });
let sb: SupabaseClient | null = null, starting: Promise<SupabaseClient> | null = null;
export function client(): Promise<SupabaseClient> { if (!configured) return Promise.reject(new Error('Accounts are not set up on this copy of SoundPop.')); return (starting ??= import('@supabase/supabase-js').then(m => (sb = m.createClient(URL_!, KEY!, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' } })))); }
const nice = (m: string) => /invalid login/i.test(m) ? 'That email and password do not match.' : /already registered/i.test(m) ? 'An account with this email already exists. Log in instead.' : /not confirmed/i.test(m) ? 'Confirm your email first. Check your inbox for the link.' : /rate limit|too many/i.test(m) ? 'Too many attempts. Wait a few minutes and try again.' : /failed to fetch|network/i.test(m) ? 'Could not reach the server. Check your connection.' : m;
const ok = (r: { data: any; error: any }): any => { if (r.error) throw new Error(nice(r.error.message)); return r.data; };
const back = () => location.origin + location.pathname;
export const Auth = {
  async signUp(email: string, password: string, name: string) { const c = await client(), r = ok(await c.auth.signUp({ email, password, options: { data: { name }, emailRedirectTo: back() } })); return !!r.session; },
  async signIn(email: string, password: string) { ok(await (await client()).auth.signInWithPassword({ email, password })); },
  async google() { ok(await (await client()).auth.signInWithOAuth({ provider: 'google', options: { redirectTo: back() } })); },
  async reset(email: string) { ok(await (await client()).auth.resetPasswordForEmail(email, { redirectTo: back() })); },
  async setPassword(password: string) { ok(await (await client()).auth.updateUser({ password })); auth.set({ recovering: false }); },
  async setName(name: string) { const c = await client(); ok(await c.auth.updateUser({ data: { name } })); ok(await c.from('profiles').update({ name }).eq('id', auth.s.user!.id)); },
  async signOut() { await flush(); await (await client()).auth.signOut({ scope: 'local' }); },
  async deleteAccount() { const c = await client(), id = auth.s.user!.id, mine = ok(await c.from('projects').select('id').eq('owner', id)) as any[]; for (const p of mine) await wipeFiles(p.id); const sh = ok(await c.from('shares').select('path').eq('owner', id)) as any[]; if (sh.length) await c.storage.from('shares').remove(sh.map(s => s.path)); ok(await c.rpc('delete_my_account')); await c.auth.signOut({ scope: 'local' }); },
};
export const displayName = (u: User | null) => (u?.user_metadata?.name as string) || (u?.user_metadata?.full_name as string) || u?.email?.split('@')[0] || '';
// sync queue
const timers = new Map<string, any>(), active = new Set<string>(); let channel: any = null;
const status = (id: string, s: 'saved' | 'saving' | 'offline' | 'error' | 'conflict') => { if (current()?.id === id) ui.set({ save: s }); };
export const conflict = new Store<{ id: string | null; remote: any }>({ id: null, remote: null });
function push(id: string, wait = 2200, retry = false) { if (!retry) status(id, navigator.onLine ? 'saving' : 'offline'); clearTimeout(timers.get(id)); timers.set(id, setTimeout(() => void run(id), wait)); }
const summary = (p: Project) => ({ bpm: p.bpm, tracks: p.tracks.length });
async function run(id: string) {
  if (active.has(id)) return push(id, 1200); const me = auth.s.user?.id; if (!me || conflict.s.id === id) return; if (!navigator.onLine) return status(id, 'offline'); const r = await getRec(id); if (!r || !r.dirty || r.owner !== me) return status(id, 'saved'); active.add(id); if (!tries.get(id)) status(id, 'saving');
  // the library retries quietly, so say so if the server has not answered for a while
  let slow: any; const arm = (ms: number) => { clearTimeout(slow); slow = setTimeout(() => status(id, 'offline'), ms); }; arm(6000);
  try {
    const c = await client(), p = r.data; if (r.rev === 0) { const e = await c.from('projects').insert({ id, owner: me, name: p.name, description: p.desc, data: { ...p, assets: {}, clips: [] }, rev: 1 }); if (e.error && e.error.code !== '23505') throw new Error(nice(e.error.message)); const n = { ...(await getRec(id))!, rev: 1 }; await db.put('projects', id, n); if (current()?.id === id) setCur({ ...current()!, rev: 1 }); r.rev = 1; }
    const big = await uploadAssets(c, id, p, arm); arm(6000); if (current()?.id === id && big.length) toast(`${big.length === 1 ? `"${big[0]}" is` : `${big.length} files are`} over the 50 MB cloud limit, so ${big.length === 1 ? 'it stays' : 'they stay'} on this device only.`, 'error');
    const row = ok(await c.from('projects').update({ name: p.name, description: p.desc, folder: p.folder ?? null, data: p, summary: summary(p), rev: r.rev + 1, deleted_at: r.deleted ? new Date(r.deleted).toISOString() : null }).eq('id', id).eq('rev', r.rev).select('rev')) as any[];
    if (!row.length) { const q = ok(await c.from('projects').select('rev,data,updated_at').eq('id', id).maybeSingle()) as any; if (!q) throw new Error('You no longer have access to this project. Your copy is still on this device.'); conflict.set({ id, remote: q }); status(id, 'conflict'); return; }
    const now = (await getRec(id))!, still = now.data.updated !== p.updated || now.deleted !== r.deleted, n: Rec = { ...now, rev: r.rev + 1, dirty: still }; await db.put('projects', id, n); if (current()?.id === id) setCur({ ...current()!, rev: r.rev + 1, dirty: still }); if (still) push(id, 800); else status(id, 'saved'); void saveVersion(c, id, p); tries.delete(id);
  } catch (e: any) { const n = (tries.get(id) ?? 0) + 1; tries.set(id, n); status(id, navigator.onLine ? 'error' : 'offline'); if (n === 1 && current()?.id === id) toast('Cloud save failed: ' + e.message + ' Your work is safe on this device and will retry.', 'error'); if (n < 40) push(id, Math.min(60000, 3000 * 2 ** n), true); } finally { clearTimeout(slow); active.delete(id); if (current()?.id !== id) await refresh(); }
}
const tries = new Map<string, number>(), lastCloudV = new Map<string, number>();
async function saveVersion(c: SupabaseClient, id: string, p: Project) { if (Date.now() - (lastCloudV.get(id) ?? 0) < 600000) return; lastCloudV.set(id, Date.now()); await c.from('project_versions').insert({ project_id: id, label: 'Autosave', data: p }); }
async function uploadAssets(c: SupabaseClient, id: string, p: Project, arm: (ms: number) => void): Promise<string[]> {
  const big: string[] = []; for (const a of Object.values(p.assets)) { const r = await db.get('assets', a.id); if (!r?.blob || r.up?.includes(id)) continue; if (r.blob.size > MAX_CLOUD_FILE) { if (!r.warned) { big.push(a.name); await db.put('assets', a.id, { ...r, warned: true }); } continue; } arm(20000 + r.blob.size / 40); const e = await c.storage.from('audio').upload(`${id}/${a.id}`, r.blob, { contentType: a.mime || 'audio/wav', upsert: false, cacheControl: '31536000' }); if (e.error && !/exist|duplicate/i.test(e.error.message)) throw new Error(/quota|exceed|size/i.test(e.error.message) ? 'The free cloud storage is full.' : e.error.message); await db.put('assets', a.id, { ...r, up: [...(r.up ?? []), id] }); } return big;
}
async function wipeFiles(id: string) { const c = await client(), l = await c.storage.from('audio').list(id, { limit: 1000 }); if (l.data?.length) await c.storage.from('audio').remove(l.data.map(f => `${id}/${f.name}`)); }
export async function pull() {
  const me = auth.s.user?.id; if (!me) return; const c = await client(), rows = ok(await c.from('projects').select('id,owner,rev,updated_at,deleted_at').order('updated_at', { ascending: false }).limit(500)) as any[], local = new Map((await db.all<Rec>('projects')).map(r => [r.id, r])), need: string[] = [];
  for (const w of rows) { const l = local.get(w.id); if (!l || l.owner !== me || (!l.dirty && l.rev < w.rev)) need.push(w.id); } for (let i = 0; i < need.length; i += 10) { const d = ok(await c.from('projects').select('*').in('id', need.slice(i, i + 10))) as any[]; for (const w of d) { if (current()?.id === w.id) continue; try { await db.put('projects', w.id, { id: w.id, data: migrate(w.data), owner: me, rev: w.rev, dirty: false, role: w.owner === me ? 'owner' : 'editor', deleted: w.deleted_at ? Date.parse(w.deleted_at) : undefined, opened: local.get(w.id)?.opened ?? 0 } satisfies Rec); } catch { /* saved by a newer version of the app */ } } }
  const ids = new Set(rows.map(r => r.id)); for (const l of local.values()) if (l.owner === me && l.rev > 0 && !l.dirty && !ids.has(l.id) && current()?.id !== l.id) await db.del('projects', l.id); await refresh(); for (const l of await db.all<Rec>('projects')) if (l.owner === me && l.dirty) push(l.id, 300);
  const inv = await c.rpc('my_invites'); if (!inv.error) auth.set({ invites: inv.data ?? [] });
}
async function pullPresets() { const c = await client(), rows = ok(await c.from('presets').select('*')) as any[], loc = new Map((await db.all<Preset>('presets')).map(p => [p.id, p])); for (const r of rows) { const l = loc.get(r.id); if (!l || (l.updated ?? 0) < Date.parse(r.updated_at)) await putPreset({ ...r.data, id: r.id, name: r.name, fav: r.fav }, false); loc.delete(r.id); } for (const p of loc.values()) presetSync.push?.(p); await loadPresets(); }
/** Move projects made before signing in into the account. */
export async function claimLocal() { const me = auth.s.user!.id; for (const r of await db.all<Rec>('projects')) if (!r.owner) { await putRec({ ...r, owner: me, rev: 0, dirty: true, role: 'owner' }); push(r.id, 200); } await refresh(); }
export async function purge(id: string) { const r = await getRec(id); if (r?.owner && r.rev > 0) { const c = await client(); if (r.role === 'owner') { await wipeFiles(id); ok(await c.from('projects').delete().eq('id', id).select('id')); } else ok(await c.from('project_members').delete().eq('project_id', id).eq('user_id', auth.s.user!.id).select('user_id')); } const { forget } = await import('./projects.ts'); await forget(id); }
export const Conflict = {
  async theirs() { const { id, remote: q } = conflict.s; if (!id) return; await snapshot('My version before loading theirs'); const r = (await getRec(id))!, data = migrate(q.data), n = { ...r, data, rev: q.rev, dirty: false }; await db.put('projects', id, n); if (current()?.id === id) { setCur(n); loadProject(data); } conflict.set({ id: null, remote: null }); status(id, 'saved'); },
  async mine() { const { id, remote: q } = conflict.s; if (!id) return; const r = (await getRec(id))!, n = { ...r, rev: q.rev, dirty: true }; await db.put('projects', id, n); if (current()?.id === id) setCur({ ...current()!, rev: q.rev }); conflict.set({ id: null, remote: null }); push(id, 50); },
  async copy() { const { id } = conflict.s; if (!id) return; await flush(); const r = (await getRec(id))!, p = { ...r.data, id: uid(), name: r.data.name + ' (my copy)', updated: Date.now() }; await putRec({ ...r, id: p.id, data: p, rev: 0, owner: auth.s.user!.id, dirty: true, role: 'owner' }); push(p.id, 100); await this.theirs(); toast(`Your version was saved as "${p.name}".`); },
};
export async function watch(id: string | null) {
  if (channel) { void sb?.removeChannel(channel); channel = null; } if (!id || !auth.s.user || !current()?.owner) return; const c = await client(); channel = c.channel('p:' + id).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'projects', filter: `id=eq.${id}` }, async (m: any) => {
    const cur = current(); if (!cur || cur.id !== id || m.new.rev <= cur.rev || active.has(id) || m.new.updated_by === auth.s.user?.id) return; if (cur.dirty || ui.s.recording) return; const q = ok(await c.from('projects').select('rev,data').eq('id', id).single()) as any; if (current()?.dirty) return; const data = migrate(q.data), n = { ...current()!, data, rev: q.rev, dirty: false }; setCur(n); await db.put('projects', id, n); proj.set(s => ({ p: data, rev: 0, undo: s.undo, redo: [] })); toast('A collaborator updated this project.');
  }).subscribe();
}
export const Team = {
  async list(id: string) { const c = await client(), m = ok(await c.from('project_members').select('user_id,role,profiles(name,email)').eq('project_id', id)) as any[], i = ok(await c.from('project_invites').select('email').eq('project_id', id)) as any[]; return { members: m.map(x => ({ id: x.user_id as string, name: x.profiles?.name || x.profiles?.email || 'Member' })), invites: i.map(x => x.email as string) }; },
  async invite(id: string, email: string) { ok(await (await client()).from('project_invites').upsert({ project_id: id, email: email.trim().toLowerCase() }).select('email')); }, async uninvite(id: string, email: string) { ok(await (await client()).from('project_invites').delete().eq('project_id', id).eq('email', email).select('email')); },
  async remove(id: string, user: string) { ok(await (await client()).from('project_members').delete().eq('project_id', id).eq('user_id', user).select('user_id')); }, async answer(id: string, yes: boolean) { ok(await (await client()).rpc(yes ? 'accept_invite' : 'decline_invite', { p: id })); auth.set(s => ({ invites: s.invites.filter(i => i.project_id !== id) })); await pull(); },
};
export const Shares = {
  async create(title: string, audio: Blob, projectId: string): Promise<string> { if (audio.size > MAX_CLOUD_FILE) throw new Error('That file is over the 50 MB sharing limit.'); const c = await client(), token = (uid() + uid()).replace(/-/g, '').slice(0, 40), path = `${auth.s.user!.id}/${token}.mp3`; const u = await c.storage.from('shares').upload(path, audio, { contentType: 'audio/mpeg' }); if (u.error) throw new Error(u.error.message); ok(await c.from('shares').insert({ token, title, path, project_id: projectId }).select('token')); return this.link(token); },
  link: (t: string) => `${back()}#listen-${t}`, async list(projectId: string) { return ok(await (await client()).from('shares').select('token,title,path,created_at').eq('project_id', projectId).order('created_at', { ascending: false })) as { token: string; title: string; path: string; created_at: string }[]; },
  async revoke(s: { token: string; path: string }) { const c = await client(); const r = await c.storage.from('shares').remove([s.path]); if (r.error) throw new Error(r.error.message); ok(await c.from('shares').delete().eq('token', s.token).select('token')); },
  async open(token: string) { const c = await client(), r = ok(await c.rpc('open_share', { t: token })) as any[]; if (!r?.length) throw new Error('This listening link does not exist or was turned off.'); return { title: r[0].title as string, url: c.storage.from('shares').getPublicUrl(r[0].path).data.publicUrl }; },
};
export const Public = {
  async list(q: string) { let x = (await client()).from('public_presets').select('id,name,author,tags,data,owner').order('created_at', { ascending: false }).limit(60); const s = q.replace(/[%_,()\\]/g, ' ').trim(); if (s) x = x.ilike('name', `%${s}%`); return ok(await x) as any[]; }, async publish(p: Preset) { ok(await (await client()).from('public_presets').insert({ name: p.name.slice(0, 60), author: displayName(auth.s.user).slice(0, 40), tags: p.tags ?? '', data: { fx: p.fx, tune: p.tune } }).select('id')); }, async remove(id: string) { ok(await (await client()).from('public_presets').delete().eq('id', id).select('id')); }, async report(id: string) { ok(await (await client()).from('preset_reports').insert({ preset: id }).select('preset')); },
};
export async function cloudVersions(id: string) { return ok(await (await client()).from('project_versions').select('id,label,data,created_at').eq('project_id', id).order('created_at', { ascending: false }).limit(30)) as any[]; }
export async function startCloud() {
  if (!configured) return; cloudHooks.h = { user: () => auth.s.user?.id ?? null, push: id => push(id) }; remote.fetch = async id => { const p = P() ?? current()?.data; if (!auth.s.user || !p) return null; const r = await (await client()).storage.from('audio').download(`${p.id}/${id}`); return r.error ? null : r.data; };
  presetSync.push = p => { if (auth.s.user) void client().then(c => c.from('presets').upsert({ id: p.id, name: p.name, fav: !!p.fav, data: { fx: p.fx, tune: p.tune, tags: p.tags } })); }; presetSync.del = id => { if (auth.s.user) void client().then(c => c.from('presets').delete().eq('id', id)); }; addEventListener('online', () => { void pull().catch(() => {}); });
  try { const c = await client(); c.auth.onAuthStateChange((ev, s) => { const was = auth.s.user?.id; auth.set({ user: s?.user ?? null, ready: true, ...(ev === 'PASSWORD_RECOVERY' ? { recovering: true } : {}) }); if (s?.user && s.user.id !== was) setTimeout(() => { void refresh(); pull().catch(e => toast('Could not load your cloud projects: ' + e.message, 'error')); pullPresets().catch(() => {}); }, 0); if (!s) { auth.set({ invites: [] }); void refresh(); } }); const { data } = await c.auth.getSession(); auth.set({ user: data.session?.user ?? null, ready: true }); } catch { auth.set({ ready: true }); }
}
