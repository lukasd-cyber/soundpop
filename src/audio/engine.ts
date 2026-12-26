/** Live transport: look-ahead scheduling, looping, metronome, recording and monitoring. Runs independently of React. */
import procUrl from '../worklet/processor.ts?worker&url';
import { audible, audioClip, blankClip, barSec, beatSec, carve, clipEnd, projectEnd } from '../core/project.ts';
import { busy, cfg, edit, followPlayhead, P, proj, ui } from '../core/store.ts';
import { uid, type Clip, type Project, type Take } from '../core/types.ts';
import { db } from '../data/db.ts';
import { assets, RATE } from './assets.ts';
import { MixGraph, type Handle } from './graph.ts';
import { playNote, prepInst, type Voice } from './instruments.ts';
import { toast } from '../ui/toast.ts';
const TIMER = `let h;onmessage=e=>{clearInterval(h);if(e.data)h=setInterval(()=>postMessage(0),e.data)}`;
interface Seg { c: number; p: number }
class Engine {
  ctx: AudioContext | null = null; g!: MixGraph; private boot: Promise<AudioContext> | null = null; private timer: Worker | null = null; private H: Handle[] = []; private segs: Seg[] = []; private sPos = 0; private sCtx = 0; private first = false; private need = new Set<string>(); private met!: GainNode; private pv!: GainNode; private startPos = 0; private view: Project | null = null; private pend: any = 0; private starting = 0; private nextBeat = 0;
  mic: { stream: MediaStream; src: MediaStreamAudioSourceNode; an: AnalyserNode; mono: GainNode; id: string } | null = null; private mon: AudioNode | null = null;
  rec: { node: AudioWorkletNode; chunks: Float32Array[]; t0: number; n: number; track: string; a: number; b: number; id: string; seq: number; pend: Float32Array[]; pn: number; pass: boolean; peaks: number[] } | null = null;
  async ready(): Promise<AudioContext> {
    if (!this.boot) this.boot = (async () => {
      if (!window.AudioWorkletNode) throw new Error('This browser cannot run the SoundPop audio engine. Try the latest Chrome, Edge, Firefox or Safari.');
      const c = new AudioContext(/firefox/i.test(navigator.userAgent) ? { latencyHint: 'interactive' } : { sampleRate: RATE, latencyHint: cfg.s.lowPower ? 'playback' : cfg.s.monitor && cfg.s.fast ? 0 : 'interactive' }); await c.audioWorklet.addModule(procUrl); this.ctx = c; this.g = new MixGraph(c, true, c.destination); this.met = c.createGain(); this.met.connect(c.destination); this.pv = c.createGain(); this.pv.connect(c.destination);
      this.timer = new Worker(URL.createObjectURL(new Blob([TIMER], { type: 'text/javascript' }))); this.timer.onmessage = () => this.tick(); if (proj.s.p) this.g.sync(P()); navigator.mediaDevices?.addEventListener?.('devicechange', () => this.deviceChange()); return c;
    })().catch(e => { this.boot = null; throw e; });
    const c = await this.boot; if (c.state !== 'running') await Promise.race([c.resume(), new Promise(r => setTimeout(r, 1500))]); return c;
  }
  get outLat() { return this.ctx ? this.ctx.outputLatency || this.ctx.baseLatency || 0.01 : 0; }
  private posAt(t: number) { let s = this.segs[0]; for (const q of this.segs) if (q.c <= t) s = q; return s ? s.p + (t - s.c) : this.startPos; }
  /** Position currently leaving the speakers. */
  pos() { if (!ui.s.playing || !this.ctx) return ui.s.pos; const t = this.ctx.currentTime - this.outLat; return this.segs.length && t < this.segs[0].c ? this.segs[0].p : this.posAt(t); }
  countLeft() { return this.ctx && this.segs.length ? this.segs[0].c - (this.ctx.currentTime - this.outLat) : 0; }
  private maxLat() { let m = 0; for (const t of this.g.p.tracks) m = Math.max(m, this.g.latency(t.id)); return m; }
  sync(p: Project, prev?: Project) {
    if (!this.ctx) return; if (this.rec) { this.g.sync({ ...p, clips: this.view!.clips }); return; } const lat = ui.s.playing ? new Map(this.g.p.tracks.map(t => [t.id, this.g.latency(t.id)])) : null; this.g.sync(p); if (!ui.s.playing || !prev) return;
    if (p.id !== prev.id) return void this.stop(); if (p.bpm !== prev.bpm || p.loop !== prev.loop || p.sig !== prev.sig) { clearTimeout(this.pend); this.pend = setTimeout(() => ui.s.playing && this.play(this.pos()), 120); return; }
    const ch = new Set<string>(), moved = new Set<string>(); for (const t of p.tracks) { const o = prev.tracks.find(q => q.id === t.id); if (o && o.line !== t.line) moved.add(t.id); if (!o || o.frozen !== t.frozen || o.inst !== t.inst || o.kit !== t.kit || Math.abs((lat!.get(t.id) ?? 0) - this.g.latency(t.id)) > 1e-4) ch.add(t.id); }
    if (moved.size) { const s = this.segs[this.segs.length - 1], a = this.posAt(this.ctx.currentTime + 0.02); if (s && this.ctx.currentTime >= s.c && a < this.sPos) this.g.follow(a, this.sPos, x => s.c + x - s.p, true, moved); }
    if (p.clips !== prev.clips) { const A = new Map(prev.clips.map(c => [c.id, c])); for (const c of p.clips) { const o = A.get(c.id); if (o !== c) { ch.add(c.track); if (o) ch.add(o.track); } A.delete(c.id); } for (const c of A.values()) ch.add(c.track); } if (p.patterns !== prev.patterns) p.clips.forEach(c => c.kind === 'drum' && ch.add(c.track)); if (ch.size) { ch.forEach(k => this.chq.add(k)); if (!this.chT) { this.flushCh(); this.chT = setTimeout(() => { this.chT = 0; if (this.chq.size) this.flushCh(); }, 110); } }
  }
  private chq = new Set<string>(); private chT: any = 0;
  private flushCh() { const q = new Set(this.chq); this.chq.clear(); if (ui.s.playing && !this.rec) this.resched(q); }
  private resched(ch: Set<string>) {
    const c = this.ctx!, s = this.segs[this.segs.length - 1]; if (!s || c.currentTime < s.c) { if (this.segs.length === 1) return void this.play(this.segs[0].p); return void this.play(this.pos()); }
    this.H = this.H.filter(h => { if (ch.has(h.t)) { h.kill(); return false; } return true; }); const a = this.posAt(c.currentTime + 0.015 + this.maxLat()); if (a < this.sPos) this.H.push(...this.g.schedule(a, this.sPos, this.wrap(), true, p => s.c + p - s.p, this.need, ch));
  }
  private wrap() { const l = this.g.p.loop, s = this.segs[this.segs.length - 1]; return l.on && l.b - l.a > 0.05 && s && s.p < l.b - 0.001 ? l.b : Infinity; }
  async play(from = ui.s.pos, countIn = 0) {
    followPlayhead.on = true;     const tok = ++this.starting, c = await this.ready(), p = this.view ?? P(); this.kill(); this.g.sync(p);
    // have what sounds first ready before the transport moves
    const on = audible(p), wait: Promise<any>[] = []; for (const k of p.clips) if (on.has(k.track) && k.start < from + 6 && clipEnd(k) > from) { if (k.kind === 'audio' && !assets.isReady(k)) wait.push(assets.prepare(k).catch(() => {})); else if (k.kind === 'midi') wait.push(prepInst(c, p.tracks.find(t => t.id === k.track)?.inst).catch(() => {})); }
    if (wait.length) { busy('play', 'Loading audio'); await Promise.race([Promise.all(wait), new Promise(r => setTimeout(r, 5000))]); busy('play', null); if (tok !== this.starting) return; }
    const t0 = c.currentTime + 0.05 + this.maxLat() + countIn; this.startPos = from; this.segs = [{ c: t0, p: from }]; this.sPos = from; this.sCtx = t0; this.first = true; this.need.clear(); this.nextBeat = Math.ceil((from - 1e-6) / beatSec(p));
    if (countIn) { const bs = beatSec(p) * (4 / p.sig[1]), n = Math.round(countIn / bs); for (let i = 0; i < n; i++) this.click(t0 - (n - i) * bs, i % p.sig[0] === 0, true); }
    this.g.setTransport(true, t0, from, p.bpm); ui.set({ playing: true, counting: countIn > 0 }); this.tick(); this.timer!.postMessage(25);
  }
  private tick() {
    const c = this.ctx!; if (!ui.s.playing) return; const p = this.g.p, hz = c.currentTime + (document.hidden ? 1.6 : 0.3) + this.maxLat();
    for (let i = 0; i < 20 && this.sCtx < hz; i++) {
      const w = this.wrap(), c0 = this.sCtx, p0 = this.sPos, at = (x: number) => c0 + x - p0, e = Math.min(p0 + (hz - c0), w); this.H.push(...this.g.schedule(p0, e, w, this.first, at, this.need)); this.first = false;
      if (cfg.s.metronome || (this.rec && cfg.s.metronome)) { const b = beatSec(p) * (4 / p.sig[1]); for (let k = Math.ceil((p0 - 1e-6) / b); k * b < e - 1e-6; k++) this.click(at(k * b), k % p.sig[0] === 0); }
      this.sPos = e; this.sCtx = at(e); if (e === w) { this.sPos = p.loop.a; this.segs.push({ c: this.sCtx, p: p.loop.a }); this.first = true; this.g.setTransport(true, this.sCtx, p.loop.a, p.bpm); if (this.segs.length > 200 && !this.rec) this.segs.splice(0, 100); }
    }
    if (this.H.length > 64) this.H = this.H.filter(h => h.end > c.currentTime); if (ui.s.counting && this.countLeft() <= 0) ui.set({ counting: false });
    if (this.rec) { if (this.rec.b < Infinity && !this.rec.pass && this.pos() > this.rec.b + 0.12) void this.stopRecord(); return; } if (this.midi) return; const end = projectEnd(p); if (this.wrap() === Infinity && this.pos() > Math.max(end + 2.5, this.startPos + (end ? 0.5 : 600))) this.stop();
  }
  /** Late-loading clips join in as soon as they are ready. */
  late() { if (!ui.s.playing || !this.need.size || !this.ctx) return; const s = this.segs[this.segs.length - 1], now = this.ctx.currentTime; if (now < s.c) return; const p = this.g.p, ok = new Set<string>(); for (const id of this.need) { const c = p.clips.find(x => x.id === id); if (!c || c.kind !== 'audio' || assets.isReady(c)) ok.add(id); } if (!ok.size) return; ok.forEach(i => this.need.delete(i)); const a = this.posAt(now + 0.02 + this.maxLat()); if (a < this.sPos) this.H.push(...this.g.schedule(a, this.sPos, this.wrap(), true, x => s.c + x - s.p, this.need, undefined, ok)); }
  private kill() { this.H.forEach(h => h.kill()); this.H = []; if (this.g) this.g.tracks.forEach(t => t.rest()); if (this.ctx) { const t = this.ctx.currentTime; this.met.gain.cancelScheduledValues(t); this.met.disconnect(); this.met = this.ctx.createGain(); this.met.gain.value = (cfg.s.metVol / 100) ** 1.5; this.met.connect(this.ctx.destination); } }
  stop(ret = true) { this.starting++; if (this.rec) { void this.stopRecord(); return; } if (this.midi) return this.stopMidi(); const at = this.pos(); clearTimeout(this.pend); this.kill(); this.timer?.postMessage(0); if (this.ctx) this.g.setTransport(false, 0, 0, P().bpm); ui.set({ playing: false, counting: false, pos: ret ? this.startPos : at }); }
  pause() { if (this.rec) return void this.stopRecord(); if (this.midi) return this.stopMidi(); this.stop(false); }
  toggle() { ui.s.playing ? this.pause() : this.play().catch(e => toast(e.message, 'error')); }
  seek(t: number) { t = Math.max(0, t); if (this.rec || this.midi) return; ui.set({ pos: t }); if (ui.s.playing) void this.play(t); }
  private click(when: number, acc: boolean, force = false) { void force; const c = this.ctx!, o = c.createOscillator(), g = c.createGain(), s = cfg.s.metSound, f = s === 'Beep' ? [1320, 880] : s === 'Wood' ? [1150, 820] : s === 'Low' ? [420, 300] : [2100, 1500]; o.type = s === 'Click' ? 'square' : s === 'Wood' ? 'triangle' : 'sine'; o.frequency.value = f[acc ? 0 : 1]; const t = Math.max(when, c.currentTime), d = s === 'Beep' ? 0.05 : s === 'Low' ? 0.04 : 0.014; g.gain.setValueAtTime((acc ? 0.5 : 0.32) * (s === 'Click' ? 0.6 : 1), t); g.gain.exponentialRampToValueAtTime(0.001, t + d * 1.6); o.connect(g).connect(this.met); o.start(t); o.stop(t + d * 2); }
  setClickVolume() { if (this.ctx) this.met.gain.setTargetAtTime((cfg.s.metVol / 100) ** 1.5, this.ctx.currentTime, 0.01); }
  previewClick() { void this.ready().then(c => { this.met.gain.value = (cfg.s.metVol / 100) ** 1.5; const b = beatSec(P()); for (let i = 0; i < 4; i++) this.click(c.currentTime + 0.05 + i * Math.min(0.5, b), i === 0); }); }
  midi: { track: string; a: number; on: Map<string, { p: number; s: number; v: number }>; notes: { p: number; s: number; l: number; v: number }[] } | null = null;
  async recordMidi(track: string) { const p = P(), a = ui.s.pos; await this.ready(); this.midi = { track, a, on: new Map(), notes: [] }; ui.set({ recording: true, keyboard: true }); await this.play(a, cfg.s.countIn * barSec(p)); }
  stopMidi() { const m = this.midi; if (!m) return; const end = this.pos(); for (const k of [...m.on.keys()]) this.midiOff(k); this.midi = null; ui.set({ recording: false }); this.stop(); if (!m.notes.length) return; const bt = beatSec(P()), bar = barSec(P()), dur = Math.max(bar, Math.ceil((end - m.a) / bar) * bar); edit('Record notes', d => { const c = blankClip(m.track, 'midi', d.tracks.find(t => t.id === m.track)?.name ?? 'Notes', m.a, dur, { midi: m.notes.map(n => ({ id: uid(), p: n.p, s: Math.max(0, (n.s - m.a) / bt), l: Math.max(0.05, n.l / bt), v: n.v })) }); d.clips.push(c); ui.set({ sel: [c.id] }); }); }
  private midiOff(k: string) { const o = this.midi?.on.get(k); if (o) { this.midi!.on.delete(k); this.midi!.notes.push({ ...o, l: Math.max(0.03, this.pos() - o.s) }); } }
  // auditioning
  private pvs: AudioBufferSourceNode | null = null; pvOn: (() => void) | null = null;
  async preview(b: AudioBuffer, off = 0, dur?: number, onEnd?: () => void) { const c = await this.ready(); this.stopPreview(); const s = c.createBufferSource(); s.buffer = b; s.connect(this.pv); s.start(0, off, dur); this.pvs = s; this.pvOn = onEnd ?? null; s.onended = () => { if (this.pvs === s) { this.pvs = null; onEnd?.(); } }; }
  stopPreview() { const s = this.pvs; this.pvs = null; if (s) { try { s.stop(); } catch { /* ended */ } this.pvOn?.(); } }
  private held = new Map<string, Voice>(); private want = new Map<string, object>();
  async noteOn(track: string, midi: number, vel = 100, k = String(midi)) { if (this.midi && this.midi.track === track && !ui.s.counting) this.midi.on.set(k, { p: midi, s: this.pos(), v: vel }); const tok = {}; this.want.set(k, tok); const c = await this.ready(), t = P().tracks.find(x => x.id === track); if (!t?.inst) return; await prepInst(c, t.inst); /* the key may have been let go while the instrument loaded */ if (this.want.get(k) !== tok) return; this.held.get(k)?.stop(c.currentTime); this.held.delete(k); const n = this.g.tracks.get(track); if (!n) return; const v = playNote(c, n.in, t.inst, midi, vel, c.currentTime + 0.002, Infinity); if (v) this.held.set(k, v); }
  noteOff(k: string) { this.want.delete(k); this.midiOff(k); const v = this.held.get(k); if (v) { v.stop(this.ctx!.currentTime); this.held.delete(k); } }
  async tapNote(track: string, midi: number, vel = 100, dur = 0.25) { const c = await this.ready(), t = P().tracks.find(x => x.id === track); if (!t?.inst) return; await prepInst(c, t.inst); const n = this.g.tracks.get(track); if (n) playNote(c, n.in, t.inst, midi, vel, c.currentTime + 0.002, dur); }
  async tapDrum(track: string, pad: string, vel = 100) { const c = await this.ready(), t = P().tracks.find(x => x.id === track), n = this.g.tracks.get(track); if (t && n) this.g.hit(t.kit ?? 'pop', pad, vel, c.currentTime + 0.002, n.in); }
  level(id: string | 'master' | 'mic'): number { const f = (a?: AnalyserNode | null) => { if (!a) return 0; const x = new Float32Array(a.fftSize); a.getFloatTimeDomainData(x); let p = 0; for (const v of x) p = Math.max(p, Math.abs(v)); return p; }; if (!this.ctx) return 0; if (id === 'mic') return f(this.mic?.an); if (id === 'master') return Math.max(f(this.g.an[0]), f(this.g.an[1])); return f(this.g.tracks.get(id)?.an); }
  // microphone
  async openMic(): Promise<void> {
    const c = await this.ready(), want = cfg.s.mic; if (this.mic && this.mic.id === want && this.mic.stream.active) return; this.closeMic(); if (!navigator.mediaDevices?.getUserMedia) throw new Error('Recording needs a secure (https) page and a browser with microphone support.');
    let st: MediaStream; const base = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 1 }, latency: { ideal: 0.005 } } as any;
    try { st = await navigator.mediaDevices.getUserMedia({ audio: { ...base, ...(want ? { deviceId: { exact: want } } : {}) } }); }
    catch (e: any) { if (want && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) { cfg.set({ mic: '' }); toast('Your chosen microphone is not connected. Using the default one.'); return this.openMic(); } throw new Error(e.name === 'NotAllowedError' ? 'Microphone access is blocked. Allow it from the icon in your browser’s address bar, then try again.' : e.name === 'NotFoundError' ? 'No microphone was found. Connect one and try again.' : e.name === 'NotReadableError' ? 'Another app is using your microphone. Close it and try again.' : 'The microphone could not be opened: ' + e.message); }
    const src = c.createMediaStreamSource(st), an = c.createAnalyser(), mono = c.createGain(); an.fftSize = 512; mono.channelCount = 1; mono.channelCountMode = 'explicit'; src.connect(mono).connect(an); this.mic = { stream: st, src, an, mono, id: want }; st.getAudioTracks()[0].onended = () => { toast('The microphone was disconnected.', 'error'); if (this.rec) void this.stopRecord(); this.closeMic(); }; this.setMonitor();
  }
  closeMic() { if (!this.mic) return; this.mic.stream.getTracks().forEach(t => { t.onended = null; t.stop(); }); this.mic.src.disconnect(); this.mic.mono.disconnect(); this.mic = null; this.mon = null; this.setMonitor(); }
  setMonitor() { const lt = this.mic && cfg.s.monitor ? this.rec?.track ?? ui.s.track : null; if (this.g && this.g.liveTrack !== lt) { this.g.liveTrack = lt; if (this.g.p) { const p = this.g.p, was = ui.s.playing && !this.rec; this.g.sync(p); if (was) this.resched(new Set(p.tracks.map(t => t.id))); } } if (!this.mic) return; if (this.mon) { try { this.mic.mono.disconnect(this.mon); } catch { /* gone */ } this.mon = null; } const t = ui.s.track && this.g.tracks.get(this.rec?.track ?? ui.s.track); if (cfg.s.monitor && t) { this.mic.mono.connect(t.in); this.mon = t.in; } }
  /** Milliseconds between singing and hearing: what the device needs, and what SoundPop adds. */
  monitorParts(track: string) { return this.ctx ? { out: this.outLat * 1000, mic: this.inLat * 1000, fx: (this.g.latency(track) + this.g.mchain.latency) * 1000 } : null; }
  monitorDelay(track: string) { return this.ctx ? (this.outLat + this.inLat + this.g.latency(track) + this.g.mchain.latency) * 1000 : 0; }
  get inLat() { return (this.mic?.stream.getAudioTracks()[0]?.getSettings() as any)?.latency || 0.01; }
  async devices() { return (await navigator.mediaDevices?.enumerateDevices?.() ?? []).filter(d => d.kind === 'audioinput'); }
  private async deviceChange() { const d = await this.devices(); if (cfg.s.mic && !d.some(x => x.deviceId === cfg.s.mic) && this.mic) toast('Audio devices changed. Check your microphone in Settings.'); window.dispatchEvent(new Event('sp-devices')); }
  target(): string | null { const p = P(), ok = (id: string | null) => p.tracks.find(t => t.id === id && (t.type === 'audio' || t.type === 'vocal')); return (ok(ui.s.track) ?? p.tracks.find(t => t.type === 'vocal') ?? p.tracks.find(t => t.type === 'audio'))?.id ?? null; }
  async record() {
    if (this.rec) return this.stopRecord(); if (this.midi) return this.stopMidi(); const sel = P().tracks.find(t => t.id === ui.s.track); if (sel?.type === 'instrument') return this.recordMidi(sel.id); const track = this.target(); if (!track) throw new Error('Add an audio or vocal track to record onto.'); if (P().tracks.find(t => t.id === track)?.frozen) throw new Error('This track is frozen. Unfreeze it to record.'); if (ui.s.playing) this.stop(false); await this.openMic(); ui.set({ track });
    const p = P(), c = this.ctx!, bar = barSec(p), rg = ui.s.range, punch = cfg.s.punch && rg && rg.b - rg.a > 0.05 ? rg : null, loop = !punch && cfg.s.loopRec && p.loop.on, a = punch ? punch.a : loop ? p.loop.a : ui.s.pos, b = punch ? punch.b : loop ? p.loop.b : Infinity, id = uid();
    this.view = { ...p, clips: carve(p.clips, track, a, b).clips, loop: { ...p.loop, on: !!loop } }; const node = new AudioWorkletNode(c, 'sp-rec', { channelCount: 1, channelCountMode: 'explicit', numberOfOutputs: 1 }), sink = c.createGain(); sink.gain.value = 0; this.mic!.mono.connect(node); node.connect(sink).connect(c.destination);
    const r = (this.rec = { node, chunks: [] as Float32Array[], t0: -1, n: 0, track, a, b, id, seq: 0, pend: [] as Float32Array[], pn: 0, pass: !!loop, peaks: [] as number[] }); node.port.onmessage = e => { if (!e.data.c) return; if (r.t0 < 0) r.t0 = e.data.t / c.sampleRate; const x = inPlace(e.data.c, e.data.t, r.t0 * c.sampleRate + r.n, c.sampleRate); r.chunks.push(x); r.n += x.length; let k = 0; for (const v of x) k = Math.max(k, Math.abs(v)); r.peaks.push(k); r.pend.push(x); r.pn += x.length; if (r.pn > c.sampleRate * 2) this.spill(r, p); };
    this.setMonitor(); const n = cfg.s.countIn, pre = punch ? Math.min(a, Math.max(1, n) * bar) : 0; ui.set({ recording: true }); await this.play(a - pre, punch ? Math.max(0, n * bar - pre) : n * bar);
  }
  private spills = new Set<Promise<any>>();
  private spill(r: NonNullable<Engine['rec']>, p: Project) { const d = join(r.pend); r.pend = []; r.pn = 0; const w = db.put('rec', `${r.id}:${String(r.seq++).padStart(6, '0')}`, { id: r.id, project: p.id, name: p.name, track: r.track, a: r.a, sr: this.ctx!.sampleRate, lead: this.recLead(r), at: Date.now(), d }).catch(() => {}); this.spills.add(w); void w.finally(() => this.spills.delete(w)); }
  private recLat() { const m = cfg.s.measured; return (m && m.mic === cfg.s.mic ? m.ms / 1000 : this.outLat + this.inLat) + cfg.s.latencyMs / 1000; }
  private recLead(r: { t0: number; a: number }) { const s = this.segs[0]; return s ? s.c + (r.a - s.p) + this.recLat() - r.t0 : 0; }
  async stopRecord() {
    const r = this.rec; if (!r) return; const c = this.ctx!, stopPos = this.pos(), segs = [...this.segs], lat = this.recLat(), early = this.countLeft() > 0; this.starting++; this.rec = null; this.view = null; this.kill(); this.timer?.postMessage(0); ui.set({ playing: false, recording: false, counting: false, pos: r.a }); await new Promise<void>(ok => { const h = r.node.port.onmessage; r.node.port.onmessage = e => { h?.call(r.node.port, e); if (e.data.end) ok(); }; setTimeout(() => r.node.port.postMessage(0), Math.min(400, lat * 1000 + 30)); setTimeout(ok, 1200); }); r.node.disconnect(); this.mic?.mono.disconnect(r.node); this.setMonitor(); this.g.sync(P());
    const clear = async () => { await Promise.all(this.spills); for (const k of await db.keys('rec')) if (k.startsWith(r.id)) await db.del('rec', k); }; if (early || !r.n) { await clear(); return; } busy('rec', 'Saving recording');
    try {
      const pcm = join(r.chunks), sr = c.sampleRate, total = pcm.length / sr, p = P(), tr = p.tracks.find(t => t.id === r.track), n = Object.values(p.assets).filter(a => a.kind === 'rec').length + 1, at = (s: Seg, pos: number) => s.c + (pos - s.p) + lat - r.t0; const parts: { a: number; off: number; dur: number }[] = [];
      if (r.pass) segs.forEach((s, i) => { const e = i < segs.length - 1 ? r.b : Math.min(r.b, stopPos), d = Math.min(e - s.p, total - at(s, s.p)); if (d > 0.3) parts.push({ a: s.p, off: at(s, s.p), dur: d }); }); else { const off = at(segs[0], r.a), d = Math.min((r.b < Infinity ? Math.min(r.b, stopPos) : stopPos) - r.a, total - off); if (d > 0.05) parts.push({ a: r.a, off, dur: d }); }
      if (!parts.length) { toast('That recording was too short to keep.'); await clear(); return; } const asset = await assets.addPcm([pcm], sr, `${tr?.name ?? 'Recording'} ${n}`, 'rec'), full = Math.max(...parts.map(x => x.dur)), last = parts[parts.length - 1], main = last.dur > full * 0.6 || parts.length === 1 ? last : parts[parts.length - 2];
      edit('Record', d => { d.assets[asset.id] = asset; const dur = r.pass ? full : main.dur, { clips, cut } = carve(d.clips, r.track, r.a, r.a + dur), old = cut.filter(k => k.kind === 'audio' && k.assetId), takes: Take[] = []; const cl = audioClip(r.track, asset.id, asset.name, r.a, dur, { offset: main.off });
        // earlier audio in this span stays available as takes
        for (const o of old.length === 1 ? old : []) { const base = o.takes?.length ? o.takes : [{ id: uid(), assetId: o.assetId!, delta: 0, name: o.name }], cur = o.takes?.find(t => t.id === o.take)?.delta ?? 0; if (o.stretch === 1 && !o.semis && !o.cents && !o.reverse && !o.warp) for (const t of base) takes.push({ ...t, delta: o.offset - cur + t.delta + (r.a - o.start) - main.off }); }
        if (old.length > 1 || (old.length === 1 && !takes.length)) toast('The audio you recorded over is still available with Undo.'); parts.forEach((x, i) => takes.push({ id: uid(), assetId: asset.id, delta: x.off - main.off, name: r.pass ? `Take ${takes.length + 1}` : `Take ${takes.length + 1}` })); if (takes.length > 1) { cl.takes = takes; cl.take = takes[takes.length - parts.length + parts.indexOf(main)].id; } d.clips = [...clips, cl]; ui.set({ sel: [cl.id] }); }); await clear(); if (tr && tr.fx[0]?.type === 'gain' && tr.fx[0].p.gain === 0 && !p.clips.some(k => k.track === tr.id && k.kind === 'audio')) { const { matchLevel } = await import('../data/presets.ts'); await matchLevel(tr.id); }
    } catch (e: any) { toast('The recording could not be saved: ' + e.message + ' It is kept for recovery when you reopen this project.', 'error'); } finally { busy('rec', null); }
  }
  /** Play clicks through the speakers and find them in the microphone signal. */
  async calibrate(): Promise<number> { for (let k = 0; ; k++) try { return await this.measure(); } catch (e: any) { if (k > 1 || !/varied/.test(e.message)) throw e; } }
  private async measure(): Promise<number> {
    if (ui.s.playing) this.stop(false); await this.openMic(); const c = this.ctx!, node = new AudioWorkletNode(c, 'sp-rec', { channelCount: 1, channelCountMode: 'explicit' }), parts: Float32Array[] = []; let t0 = -1, got = 0; node.port.onmessage = e => { if (e.data.c) { if (t0 < 0) t0 = e.data.t / c.sampleRate; const x = inPlace(e.data.c, e.data.t, t0 * c.sampleRate + got, c.sampleRate); got += x.length; parts.push(x); } }; this.mic!.mono.connect(node); const mute = c.createGain(); mute.gain.value = 0; node.connect(mute).connect(c.destination); const mon = this.mon; if (mon) this.mic!.mono.disconnect(mon); const T = [0, 1, 2, 3, 4, 5].map(i => c.currentTime + 0.4 + i * 0.45); for (const t of T) { const o = c.createOscillator(), g = c.createGain(); o.type = 'square'; o.frequency.value = 1800; g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.02); o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.03); }
    await new Promise(r => setTimeout(r, 3400)); this.mic!.mono.disconnect(node); if (mon) this.mic!.mono.connect(mon); const x = join(parts), sr = c.sampleRate, L: number[] = []; let fl = 0; for (let i = 0; i < sr * 0.2; i++) fl = Math.max(fl, Math.abs(x[i] || 0)); for (const t of T) { const s = Math.round((t - t0) * sr); let pk = 0; for (let i = s; i < s + sr * 0.35; i++) pk = Math.max(pk, Math.abs(x[i] || 0)); if (pk < fl * 3 + 0.004) continue; for (let i = s; i < s + sr * 0.35; i++) if (Math.abs(x[i] || 0) > pk * 0.4) { L.push((i - s) / sr); break; } } if (L.length < 4) throw new Error('The clicks were not heard. Turn your speakers up, place the microphone near them (no headphones), and try again.'); L.sort((a, b) => a - b); const m = L[L.length >> 1]; if (L[L.length - 2] - L[1] > 0.004) throw new Error('The results varied too much. Try again somewhere quieter.'); const ms = Math.round(m * 10000) / 10; cfg.set({ measured: { mic: cfg.s.mic, ms }, latencyMs: 0 }); return ms;
  }
}
/** Puts silence in front of a chunk that starts later than expected, so lost audio leaves a hole instead of moving everything after it. */
export function inPlace(x: Float32Array, at: number, want: number, sr: number): Float32Array { const gap = Math.round(at - want); if (gap <= 0) return x; const o = new Float32Array(Math.min(gap, sr * 30) + x.length); o.set(x, o.length - x.length); return o; }
export const join = (a: Float32Array[]) => { const o = new Float32Array(a.reduce((s, x) => s + x.length, 0)); let k = 0; for (const x of a) { o.set(x, k); k += x.length; } return o; };
export const engine = new Engine();
proj.on((s, prev) => { if (s.p !== prev.p && s.p) engine.sync(s.p, prev.p); }); assets.onChange(() => engine.late()); cfg.on((s, p) => { if (s.monitor !== p.monitor) engine.setMonitor(); if (s.metVol !== p.metVol) engine.setClickVolume(); }); ui.on((s, p) => { if (s.track !== p.track && !s.recording) engine.setMonitor(); });
export { procUrl };
export type { Clip };
