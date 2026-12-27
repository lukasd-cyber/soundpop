import { createRoot } from 'react-dom/client';
import App from './ui/App.tsx';
createRoot(document.getElementById('root')!).render(<App />);
// the hosted preview does not allow service workers, so offline loading is only for the public site
if (import.meta.env.PROD && 'serviceWorker' in navigator && !(window as any).claude && location.protocol === 'https:') navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
// after an update, an old tab may ask for a file that no longer exists; a reload picks up the new build
addEventListener('vite:preloadError', e => { e.preventDefault(); location.reload(); });
const warm = () => { void import('./ui/studio/Studio.tsx'); void import('./audio/engine.ts').then(m => fetch(m.procUrl).catch(() => {})); };
(window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 1500)))(warm);
if (new URLSearchParams(location.search).has('e2e')) void Promise.all([import('./audio/engine.ts'), import('./core/store.ts'), import('./core/actions.ts'), import('./audio/render.ts'), import('./audio/assets.ts'), import('./data/projects.ts'), import('./audio/worker.ts'), import('./audio/fx.ts'), import('./data/presets.ts'), import('./data/demo.ts'), import('./core/project.ts'), import('./audio/instruments.ts'), import('./data/loops.ts'), import('./data/bandlab.ts'), import('./audio/probe.ts'), import('./data/styles.ts'), import('./audio/separate.ts'), import('./audio/ahead.ts'), import('./data/presetlink.ts')]).then(([e, s, a, r, as, p, w, f, pr, d, cp, ins, lo, bl, pb, sy, se, ah, pk]) => { (window as any).sp = { ...e, ...s, ...a, ...r, ...as, ...p, ...w, ...f, ...pr, ...d, ...cp, ...ins, ...lo, ...bl, ...pb, ...sy, ...se, ...ah, ...pk }; });
