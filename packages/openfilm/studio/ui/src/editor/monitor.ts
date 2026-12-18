type Point = { atMs: number; value: number };

// Sorted on insertion and on load. Avoid sorting each lane on every playback tick.
export function automationAt(points: Point[], ms: number, fallback: number) {
  if (!points.length) return fallback;
  let low = 0, high = points.length - 1;
  if (ms <= points[low].atMs) return points[low].value;
  if (ms >= points[high].atMs) return points[high].value;
  while (high - low > 1) {
    const mid = (low + high) >>> 1;
    if (points[mid].atMs <= ms) low = mid;
    else high = mid;
  }
  const left = points[low], right = points[high];
  return left.value + (right.value - left.value) * (ms - left.atMs) / (right.atMs - left.atMs);
}

// Timeline sounds carry an encoded URL pathname. The mix file uses project-relative paths.
export function monitorId(path: string, folder: string) {
  const relative = path.startsWith(folder) ? path.slice(folder.length) : path;
  let src = relative.replace(/^\/+/, '');
  try { src = decodeURIComponent(src); } catch { /* keep malformed literal names intact */ }
  return src.replace(/\.[^./]+$/, '');
}

type EqType = 'highpass' | 'lowpass' | 'peaking' | 'lowshelf' | 'highshelf';
type EqBand = { type: EqType; freq: number; q: number; gainDb: number };
type Compressor = { thresholdDb: number; ratio: number; attackMs: number; releaseMs: number; kneeDb?: number; makeupDb?: number };
type Gate = { thresholdDb: number; attackMs: number; releaseMs: number; ratio?: number };
type Limiter = { ceilingDb: number; releaseMs: number };
type Send = { busId: string; levelDb: number; preFader: boolean };
export type Strip = {
  id: string; gainDb: number; pan: number; mute: boolean; solo: boolean;
  gainAutomation: Point[]; panAutomation: Point[];
  eq?: EqBand[]; compressor?: Compressor | null; gate?: Gate | null;
  limiter?: Limiter | null; sends?: Send[];
};
export type MonitorChain = { tracks: Strip[]; buses?: Strip[]; master: Strip };
export type Channel = Required<Strip> & {name?:string};
export type { EqType, Point };

export function sendTargets<T extends {id:string}>(buses:T[], from:string|null, sends:Send[], editing = -1) {
  const after = from === null ? 0 : buses.findIndex(b => b.id === from) + 1;
  if (from !== null && !after) return [];
  const occupied = new Set(sends.filter((_,i) => i !== editing).map(s => s.busId));
  return buses.slice(after).filter(bus => !occupied.has(bus.id));
}

export function busName(chain:MonitorChain,raw:string) {
  const id=raw.trim().normalize('NFC');
  if (!/^[\p{L}\p{N}_ -]{1,48}$/u.test(id)) return null;
  const taken=[chain.master,...chain.tracks,...(chain.buses ?? [])];
  return taken.some(c=>c.id.normalize('NFC').toLowerCase()===id.toLowerCase()) ? null : id;
}

// Apply to a draft only. Removing a bus must remove every reference in the same save.
export function removeBus(draft:{tracks:Channel[];buses:Channel[]},id:string) {
  draft.buses=draft.buses.filter(b=>b.id!==id);
  for (const c of [...draft.tracks,...draft.buses]) c.sends=c.sends.filter(s=>s.busId!==id);
}

export function monitorPlan(chain: MonitorChain | null) {
  const tracks = new Map(chain?.tracks.map(track => [track.id,track]));
  const buses = chain?.buses ?? [];
  const returns = new Map(buses.map(bus => [bus.id,bus]));
  const soloBuses = new Set(buses.filter(bus => bus.solo).map(bus => bus.id));
  const solo = soloBuses.size > 0 || !!chain?.tracks.some(track => track.solo);
  const moving = !!chain && [chain.master,...chain.tracks,...buses].some(c => c.gainAutomation.length || c.panAutomation.length);
  const get = (id:string|null,bus=false) => id === null ? chain?.master : (bus ? returns : tracks).get(id);
  const audible = (id:string|null,bus=false) => {
    const c = get(id,bus);
    if (c?.mute) return false;
    return id === null || !solo || !!c?.solo || (!bus && !!c?.sends?.some(s => soloBuses.has(s.busId)));
  };
  return {
    moving, get, returns,
    sends(id:string|null,bus=false) {
      if (id === null || !audible(id,bus)) return [];
      const allowed = new Set(sendTargets(buses,bus ? id : null,[]).map(b => b.id));
      return (get(id,bus)?.sends ?? []).filter(s => allowed.delete(s.busId));
    },
    level(id: string | null, ms: number, bus=false) {
      const strip = get(id,bus);
      const db = strip ? strip.gainDb + automationAt(strip.gainAutomation,ms,0) : 0;
      const pan = strip ? automationAt(strip.panAutomation,ms,strip.pan) : 0;
      return {gain:audible(id,bus) ? Math.pow(10,Math.min(48,db)/20) : 0,pan:Math.max(-1,Math.min(1,pan))};
    },
  };
}
