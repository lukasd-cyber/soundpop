import type { TuneParams } from '../dsp/autotune.ts';
export const SCHEMA = 1, MAX_TRACKS = 60;
export type TrackType = 'audio' | 'vocal' | 'instrument' | 'drum' | 'folder';
export interface Asset { id: string; name: string; dur: number; sr: number; ch: number; mime: string; size: number; kind: 'import' | 'rec' | 'render' | 'loop' | 'sample' }
export interface FxInst { /** set when a voice style added it */ style?: string; id: string; type: string; on: boolean; p: Record<string, number> }
export interface InstrState { id: string; attack: number; release: number; tone: number; octave: number; sampler?: SamplerState }
export interface SamplerState { assetId: string; root: number; start: number; end: number; tune: number; attack: number; decay: number; sustain: number; release: number; loop: boolean }
export interface LinePt { t: number; v: number }
export interface Track { /** a double or harmony made by a tool, which AutoMix leaves at its level */ back?: boolean; /** volume (dB) and pan (-1 to 1) lines along the song, on top of the fader and dial */ line?: { vol?: LinePt[]; pan?: LinePt[] }; id: string; type: TrackType; name: string; color: string; icon: string; mute: boolean; solo: boolean; vol: number; pan: number; parent: string | null; collapsed?: boolean; tune: TuneParams; fx: FxInst[]; inst?: InstrState; kit?: string; frozen?: { assetId: string; start: number } | null; monitor?: boolean }
export interface Take { id: string; assetId: string; delta: number; name: string }
export interface PitchNote { id: string; s: number; e: number; m: number; to: number; amt: number }
export interface MidiNote { id: string; p: number; s: number; l: number; v: number }
/** All clip times are seconds on the project timeline. For audio, offset is into the processed source. */
export interface Clip {
  id: string; track: string; kind: 'audio' | 'midi' | 'drum'; name: string; start: number; dur: number; color?: string;
  assetId?: string; offset: number; gain: number; fadeIn: number; fadeOut: number; reverse?: boolean; semis: number; cents: number; stretch: number; keep: boolean; muted?: boolean;
  mutes?: [number, number][]; warp?: [number, number][]; notes?: PitchNote[]; takes?: Take[]; take?: string;
  midi?: MidiNote[]; pattern?: string;
}
export interface Pattern { id: string; name: string; steps: number; div: number; swing: number; rows: Record<string, number[]> }
export interface Mastering { on: boolean; preset: string; p: Record<string, number> }
export interface Project {
  schema: number; id: string; name: string; desc: string; /** the words, as plain text */ lyrics?: string; cover?: string; folder?: string; bpm: number; sig: [number, number]; key: number; scale: string;
  tracks: Track[]; clips: Clip[]; assets: Record<string, Asset>; patterns: Pattern[]; master: { vol: number; fx: FxInst[]; mastering: Mastering };
  loop: { on: boolean; a: number; b: number }; created: number; updated: number;
}
export interface Preset { id: string; name: string; fx: FxInst[]; tune?: TuneParams; fav?: boolean; tags?: string; built?: boolean; group?: string; desc?: string; author?: string; updated?: number; /** the page this preset was copied from */ from?: string; /** which version of the BandLab conversion made it */ v?: number }
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'x' + Math.random().toString(36).slice(2) + Date.now().toString(36));
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const dbGain = (d: number) => (d <= -60 ? 0 : 10 ** (d / 20));
