import { Store } from '../core/store.ts';
export interface Toast { id: number; msg: string; kind: 'info' | 'error'; action?: { label: string; run: () => void } }
export const toasts = new Store<{ list: Toast[] }>({ list: [] }); let n = 0;
export function toast(msg: string, kind: Toast['kind'] = 'info', action?: Toast['action'], ms = action ? 9000 : kind === 'error' ? 7500 : 3800) { if (toasts.s.list.some(t => t.msg === msg)) return; const id = ++n; toasts.set(s => ({ list: [...s.list.slice(-3), { id, msg, kind, action }] })); setTimeout(() => dismiss(id), ms); }
export const dismiss = (id: number) => toasts.set(s => ({ list: s.list.filter(t => t.id !== id) }));
