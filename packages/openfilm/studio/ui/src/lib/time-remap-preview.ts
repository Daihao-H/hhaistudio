import type { ClipTimeRemap, Film } from '@/api';
import { parseFilmDocLoc } from './film.ts';

export function applyTimeRemapPreview(film: Film, loc: string, remap: ClipTimeRemap | null): Film {
  const at = parseFilmDocLoc(loc);
  if (!at) return film;
  const tracks = [...film.tracks];
  const track = tracks[at.track];
  const clip = track?.clips[at.clip];
  if (!track || !clip) return film;
  const clips = [...track.clips];
  const { timeRemap: _previous, ...rest } = clip;
  clips[at.clip] = remap ? { ...rest, timeRemap: remap } : rest;
  tracks[at.track] = { ...track, clips };
  return { ...film, tracks };
}
