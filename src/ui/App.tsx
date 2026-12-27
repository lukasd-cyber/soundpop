import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import './theme.css';
import { cfg, proj, useStore } from '../core/store.ts';
import { startCloud } from '../data/cloud.ts';
import { closeProject, flush, openProject, refresh } from '../data/projects.ts';
import { loadPresets } from '../data/presets.ts';
import { openDemo } from '../data/demo.ts';
import { AskHost, Btn, MenuHost } from './controls.tsx';
import { AuthPage, ChooseUsername, Dashboard, Listen, NewPassword } from './Account.tsx';
import Landing, { Credits } from './Landing.tsx';
import { dismiss, toast, toasts } from './toast.ts';
import { FXMAP } from '../audio/fx.ts';
import type { Preset } from '../core/types.ts';
import { importPacked, packed, unpackPreset } from '../data/presetlink.ts';
const Studio = lazy(() => import('./studio/Studio.tsx'));
const Toasts = () => { const l = useStore(toasts, s => s.list); return <div className="toasts" aria-live="polite">{l.map(t => <div key={t.id} className={'toast ' + t.kind} role={t.kind === 'error' ? 'alert' : 'status'}><span>{t.msg}</span>{t.action && <Btn k="sm" onClick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</Btn>}<Btn k="sm" i="x" title="Dismiss" onClick={() => dismiss(t.id)} /></div>)}</div>; };
class Guard extends Component<{ children: ReactNode }, { e: Error | null }> { state = { e: null as Error | null }; static getDerivedStateFromError(e: Error) { return { e }; } componentDidCatch(e: Error) { console.error(e); void flush(); } render() { const e = this.state.e; return e ? <div className="auth"><div><h1>Something broke on this screen</h1><p className="mut">Your project is saved on this device up to the last change. Reload to carry on.</p><p className="small mut">{e.message}</p><Btn k="pri" onClick={() => location.reload()}>Reload</Btn></div></div> : this.props.children; } }
const hash = () => decodeURIComponent(location.hash.slice(1));
/** Polls the published version so an open tab can offer the update. Nothing reloads by itself. */
function useUpdates() { useEffect(() => { if (!import.meta.env.PROD || (window as any).claude) return; let told = false; const f = async () => { if (told || document.hidden) return; try { const r = await fetch(`${import.meta.env.BASE_URL}version.json?${Date.now()}`, { cache: 'no-store' }), v = await r.json(); if (v.build !== __BUILD__) { told = true; toast('A new version of SoundPop is ready. Your work is saved.', 'info', { label: 'Refresh', run: () => { void flush().then(() => location.reload()); } }, 600000); } } catch { /* offline */ } }; const h = setInterval(f, 5 * 60000); document.addEventListener('visibilitychange', f); return () => { clearInterval(h); document.removeEventListener('visibilitychange', f); }; }, []); }
/** What someone sees when they open a preset link in their browser. */
function PresetPage({ code, go }: { code: string; go: (x: string) => void }) {
  const [p, setP] = useState<Preset | null>(null), [err, setErr] = useState(''), [w, setW] = useState(false); useEffect(() => { let ok = true; setP(null); setErr(''); unpackPreset(code).then(r => ok && setP(r.preset), e => ok && setErr(e.message)); return () => { ok = false; }; }, [code]);
  const add = async () => { setW(true); try { const r = await importPacked(code); toast(r.had ? `${r.preset.name} is already in My presets.` : `${r.preset.name} saved. Open a project, press Presets, then My presets.`, 'info', undefined, 9000); go('projects'); } catch (e: any) { setErr(e.message); } finally { setW(false); } };
  return <div className="auth"><div>{err ? <><h1>This preset could not be opened</h1><p>{err}</p><Btn k="pri" onClick={() => go('')}>Go to SoundPop</Btn></> : p ? <><h1>{p.name}</h1><p className="mut">A vocal preset for SoundPop, the free studio in your browser.</p><p>{[...(p.tune ? ['AutoTune'] : []), ...p.fx.map(f => FXMAP.get(f.type)!.name)].join(', ')}</p><Btn k="pri" disabled={w} onClick={() => void add()}>Add to my presets</Btn></> : <p className="mut">Opening the preset</p>}</div></div>;
}
export default function App() {
  const [r, setR] = useState(hash()), theme = useStore(cfg, s => s.theme), compact = useStore(cfg, s => s.compact), [err, setErr] = useState(''), id = useStore(proj, s => s.p?.id), go = (x: string) => { if (x === '') history.pushState(null, '', location.pathname + location.search); else location.hash = x; setR(x); }; useUpdates(); useEffect(() => { const f = () => setR(hash()); addEventListener('hashchange', f); addEventListener('popstate', f); void loadPresets(); void refresh(); void startCloud(); return () => { removeEventListener('hashchange', f); removeEventListener('popstate', f); }; }, []); useEffect(() => { document.documentElement.dataset.look = theme; document.documentElement.dataset.compact = String(compact); }, [theme, compact]);
  const pid = r.startsWith('studio-') ? r.slice(7) : null; useEffect(() => { setErr(''); if (pid && proj.s.p?.id !== pid) openProject(pid).catch(e => setErr(e.message)); if (!pid && proj.s.p) void closeProject(); }, [pid]); useEffect(() => { document.title = pid ? `${proj.s.p?.name ?? 'Studio'} | SoundPop` : 'SoundPop'; }, [pid, id]); const open = (x: string) => go('studio-' + x);
  let v: ReactNode; if (pid) v = err ? <div className="auth"><div><h1>This project could not be opened</h1><p>{err}</p><Btn k="pri" onClick={() => go('projects')}>Back to projects</Btn></div></div> : id === pid ? <Suspense fallback={null}><Studio key={pid} home={() => go('projects')} /></Suspense> : null; else if (r.startsWith('listen-')) v = <Listen token={r.slice(7)} go={go} />; else if (r.startsWith('preset-')) v = <PresetPage code={packed('#' + r)[0] ?? ''} go={go} />; else if (r === 'projects') v = <Dashboard open={open} go={go} />; else if (r === 'login' || r === 'signup' || r === 'reset') v = <AuthPage mode={r} go={go} />; else if (r === 'credits') v = <Credits back={() => go('')} />; else v = <Landing go={go} demo={() => void openDemo().then(open).catch(e => toast(e.message, 'error'))} />;
  return <Guard>{v}{r === 'projects' && <ChooseUsername />}<NewPassword /><MenuHost /><AskHost /><Toasts /></Guard>;
}
