import type { AudioOrigin } from '@/lib/audio-node/audio-node-meta';

export type DubRunRowStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
export type DubRunState = 'running' | 'done' | 'cancelled';

export interface DubRunRowDto {
  rowId: string;
  text: string;
  voiceId: string;
  speed?: number;
  status: DubRunRowStatus;
  path?: string;
  saved?: string;
  durationMs?: number;
  error?: string;
  attempts: number;
}

export interface DubRunDto {
  id: string;
  model: string;
  state: DubRunState;
  cancelRequested: boolean;
  createdAt: number;
  updatedAt: number;
  summary: { total: number; queued: number; running: number; done: number; failed: number; cancelled: number };
  rows: DubRunRowDto[];
}

export interface DubCaptionResult {
  ok: boolean;
  vttSrc: string;
  srtSrc: string;
  text: string;
  srtText: string;
  cueCount: number;
}

/** 前端请求铺到时间轴的一批配音条目（均已完成生成，带实测时长与起止位置）。 */
export interface DubPlaceItem {
  rowId: string;
  path: string;
  durationMs: number;
  startMs: number;
  text: string;
  origin: AudioOrigin;
}

export interface DubScriptPlaceInput {
  items: DubPlaceItem[];
  vttSrc: string;
  srtSrc: string;
  label: string;
  withCaptions: boolean;
}

type FetchLike = typeof fetch;

async function jsonCall<T>(fetchImpl: FetchLike, url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetchImpl(url, {
    method,
    ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const parsed = await res.json().catch(() => null) as ({ error?: string } & Record<string, unknown>) | null;
  const data = parsed && typeof parsed === 'object' ? parsed : {};
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data as T;
}

export function startDubScriptRun(
  body: {
    folder?: string;
    projectId?: string | null;
    model: string;
    rows: Array<{ rowId: string; text: string; voiceId: string; speed?: number }>;
  },
  fetchImpl: FetchLike = fetch,
): Promise<{ run: DubRunDto }> {
  return jsonCall(fetchImpl, '/api/dub-script/runs', 'POST', body);
}

export function fetchDubScriptRun(id: string, fetchImpl: FetchLike = fetch): Promise<{ run: DubRunDto }> {
  return jsonCall(fetchImpl, `/api/dub-script/runs/${encodeURIComponent(id)}`, 'GET');
}

export function cancelDubScriptRun(id: string, fetchImpl: FetchLike = fetch): Promise<{ run: DubRunDto }> {
  return jsonCall(fetchImpl, `/api/dub-script/runs/${encodeURIComponent(id)}/cancel`, 'POST');
}

export function retryDubScriptRun(id: string, rowIds?: string[], fetchImpl: FetchLike = fetch): Promise<{ run: DubRunDto }> {
  return jsonCall(fetchImpl, `/api/dub-script/runs/${encodeURIComponent(id)}/retry`, 'POST', rowIds ? { rowIds } : {});
}

export function createDubScriptCaptions(
  body: { folder?: string; projectId?: string | null; name?: string; cues: Array<{ startSec: number; endSec: number; text: string }> },
  fetchImpl: FetchLike = fetch,
): Promise<DubCaptionResult> {
  return jsonCall(fetchImpl, '/api/dub-script/captions', 'POST', body);
}

export function dubSrtDownloadUrl(folder: string, srtSrc: string): string {
  return `/api/dub-script/srt-file?folder=${encodeURIComponent(folder)}&src=${encodeURIComponent(srtSrc)}`;
}

export function voiceSampleAudioUrl(voiceId: string): string {
  return `/api/voices/${encodeURIComponent(voiceId)}/audio`;
}

/** 与 AudioResultList / AudioWorkbench 一致的试听与下载地址。 */
export function dubAudioPlayUrl(pathOrSaved: string): string {
  return `/api/saved/file?path=${encodeURIComponent(pathOrSaved)}`;
}
