/** One stored pan point, as panCurve writes it (src/pan-curve.mjs). */
export interface PanCurvePoint { at: number; value: number; interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }
/** A sound's fades in the mix: `in` / `out` film seconds of ramp, `length` its film seconds, `skip` seconds cut off its start. */
export interface MixFade { in: number; out: number; length: number; skip: number; curve?: readonly [number, number] }
/** A sound's channel treatment (E-09): each side's linear gain, and the panner's setting. */
export interface MixTreatment { channelVolume?: { left?: number; right?: number }; panner?: { balance?: number; mode?: 'balance' | 'pan' } }
export interface MixClip extends MixTreatment { file: string; at: number; from: number; to?: number; volume: number; volumeCurve?: { at: number; gainDb: number }[]; panCurve?: PanCurvePoint[]; speed?: number; speedCurve?: { at: number; speed: number }[]; speedCurveOffset?: number; timeRemap?: import('./time-remap.mjs').ClipTimeRemap; timeRemapOffset?: number; timeRemapLength?: number; fade?: MixFade; audioFx?: import('./film-doc.mjs').FilmAudioFx[]; channels?: number }
export type MixSound = MixTreatment & { src: string; at?: number; from?: number; to?: number; volume?: number; volumeCurve?: { at: number; gainDb: number }[]; panCurve?: PanCurvePoint[]; speed?: number; speedCurve?: { at: number; speed: number }[]; speedCurveOffset?: number; timeRemap?: import('./time-remap.mjs').ClipTimeRemap; timeRemapOffset?: number; timeRemapLength?: number; fade?: readonly [number, number]; curve?: readonly [number, number]; audioFx?: import('./film-doc.mjs').FilmAudioFx[] };
export declare function audioClips(root: string, entry: string, clips: MixSound[] | undefined, from?: number): MixClip[];
/** Render output-to-source audio sections; forward/reverse sections keep pitch, a hold repeats one source sample. */
export declare function audioSectionGraph(source: string, key: string, parts: { from: number; to: number; speed: number; length?: number; seconds?: number }[]): { lines: string[]; out: string };
/** Speed a source-local curve in constant-rate segments, then concatenate them into one stream.
 * @param {string} source @param {string} key @param {{ at: number; speed: number }[]} curve @param {number} [offset]
 * @returns {{ lines: string[]; out: string }}
 */
export declare function tempoCurveGraph(source: string, key: string, curve: { at: number; speed: number }[], offset?: number): { lines: string[]; out: string };
export declare function fadeFilter(fade: MixFade | undefined): string;
export declare function mix(clips: MixClip[], duration: number, file: string, codec?: string[]): Promise<void>;
/** A mix's inputs and filter graph: a file used by several clips is one input, split. */
export declare function mixGraph(clips: MixClip[], duration: number): { inputs: string[]; filter: string };
/** How long a mix's command may be before its graph goes in a file. */
export declare const COMMAND_ROOM: number;
/** A sound's volumeCurve on its mix stream's clock (source seconds → the stream's `t`), straight lines in dB. */
export declare function volumeKnotsOf(sound: MixSound & { src?: string }): { at: number; gainDb: number }[];
/** A sound's gain stage in a mix: its volumeCurve as a per-frame gain, else its constant `volume`. */
export declare function volumeStageOf(sound: (MixSound & { src?: string }) | MixClip): string;
/** A sound's panCurve on its mix stream's clock: one curve, one conversion, as volumeKnotsOf's (pan reading). */
export declare function panKnotsOf(sound: MixSound & { src?: string }): { at: number; value: number; interp?: 'hold' | 'easeIn' | 'easeOut' | 'easeInOut' }[];
/** A sound's pan stage in a mix: its panCurve as a per-sample equal-power pan, else '' (nothing). */
export declare function panStageOf(sound: (MixSound & { src?: string }) | MixClip): string;
/** The option that reads a filter graph from a file, for this ffmpeg: `-/filter_complex` from 7 on, `-filter_complex_script` before. */
export declare function filterScriptOption(): Promise<string>;
/** A film opened in a browser to be drawn: what `look` and `render` start from. */
export interface OpenFilm {
  root: string; entry: string; dir: string; name: string;
  film: import('./host.mjs').FilmPage;
  browser: import('playwright-core').Browser;
  site: { url: string; close(): Promise<void> };
  close(): Promise<void>;
}
/** `playable`: the picture is wanted, so footage the browser does not decode is served as a copy it plays (the film's video clips, or these files). */
export declare function open(target: string, opts?: { root?: string; playable?: boolean | string[]; signal?: AbortSignal }): Promise<OpenFilm>;
/** The film's sound from `from` seconds on, as clips to mix: its sound clips and its videos' own sound. */
export declare function filmSound(s: OpenFilm, from: number): Promise<MixClip[]>;
export declare class UsageError extends Error {}
/** Stop a process at once, with its children on Windows. */
export declare function kill(proc: import('node:child_process').ChildProcess): void;
/** Run ffmpeg (`-nostdin`, errors only) with `args`; rejects with its error, or when it runs past `timeoutMs`. */
export declare function ffmpeg(args: string[], opts?: { input?: boolean; timeoutMs?: number; what?: string }): { proc: import('node:child_process').ChildProcess; done: Promise<void> };

/** Where a path the film asks for (a sound's `src`, resolved from the entry as the browser would) lives on disk; throws for one outside the film's folder, or a link out of it that is not media the person linked (src/media-links.mjs). */
export declare function fileOf(root: string, entry: string, src: string): string;
/** A sound as a film or a page lists it: a path, and numbers where numbers go; throws otherwise. */
export declare function checkSound<T extends { src: string }>(sound: T): T;
