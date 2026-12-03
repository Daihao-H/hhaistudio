/**
 * What this release brings, said to the person after an update, in every language Studio speaks (a release without them
 * all does not compile), grouped as new, improved and fixed. Only this release's: the dialog tells what the version now
 * running brings, and the changelog on GitHub keeps every release's.
 *
 * Written when a release is made (the "Version packages" pull request), in place of the release before's: the
 * changesets say everything that changed, for the changelog; these say every change a person would notice, in their
 * words, one line each (at most 24). A version without them fails the tests (whats-new.test.ts), so that pull request
 * cannot be merged until they are written.
 *
 * After an update they appear once (Studio's prefs keep `seenVersion`). A new install shows none: there is nothing it
 * was updated from.
 */
import type { Language } from '@/i18n';
/* 相对路径：node --test 跑这个文件时不认识 '@' 这个别名 */
import { LOCALE_ONLY } from '../i18n/locale-only.ts';

export type NoteKind = 'new' | 'improved' | 'fixed';
export interface ReleaseNote { kind: NoteKind; text: string }
export interface ReleaseNotes { version: string; date: string; notes: Record<Language, ReleaseNote[]> }

export const RELEASE: ReleaseNotes = {
  "version": "1.0.11",
  "date": "2026-12-03",
  "notes": {
    "en": LOCALE_ONLY ? [] : [
      { "kind": "new", "text": "The sound library gains combined filters, search suggestions, similar-sound results and quicker folder organisation." },
      { "kind": "new", "text": "Voice transform can isolate vocals, change pitch, reduce noise, match loudness or use a voice from your own library." },
      { "kind": "new", "text": "Mozart AI online music is available; sign-in and session renewal persist across restarts." },
      { "kind": "improved", "text": "Local H3 video gets base and accelerator choices, seed control and clips up to 15 seconds." },
      { "kind": "new", "text": "Generation metrics show image and video timings, including model loading, sampling and cache hits." },
      { "kind": "improved", "text": "Startup reads optional library content later, shared model status avoids duplicate requests, and idle voice engines release memory." },
    ],
    "zh-CN": [
      { "kind": "new", "text": "音效库支持组合筛选、搜索建议、相似音效，并让文件夹归类更顺手。" },
      { "kind": "new", "text": "新增声音转化：分离人声、变调、降噪、统一响度，或用本机音色换一种声音。" },
      { "kind": "new", "text": "新增 Mozart AI 在线音乐；登录状态与自动续期可跨重启保留。" },
      { "kind": "improved", "text": "本地 H3 视频支持基础模型与加速器选择、种子控制，最长可生成 15 秒片段。" },
      { "kind": "new", "text": "新增生成实测：分别查看出图与视频的模型加载、采样、总耗时和缓存命中。" },
      { "kind": "improved", "text": "启动时延后读取可选素材，模型状态改为共享请求；配音引擎空闲后自动释放内存。" },
    ],
    "ja": LOCALE_ONLY ? [] : [
      { "kind": "new", "text": "サウンドライブラリに複合フィルター、検索候補、似た音、フォルダ整理の新しい操作を追加。" },
      { "kind": "new", "text": "声の変換で、人声の分離、ピッチ変更、ノイズ低減、音量調整、ライブラリの音色への変更ができます。" },
      { "kind": "new", "text": "Mozart AI のオンライン音楽を追加。ログインとセッション更新は再起動後も保持されます。" },
      { "kind": "improved", "text": "ローカル H3 動画にベース・加速器の選択とシード指定を追加。最長 15 秒のクリップを生成できます。" },
      { "kind": "new", "text": "生成実測で、画像と動画のモデル読み込み、サンプリング、合計時間、キャッシュ命中を確認できます。" },
      { "kind": "improved", "text": "起動時の任意素材の読み込みを後ろ倒しにし、モデル状態の取得を共有。未使用の音声エンジンはメモリを解放します。" },
    ],
    "ko": LOCALE_ONLY ? [] : [
      { "kind": "new", "text": "사운드 라이브러리에 조합 필터, 검색 추천, 비슷한 사운드, 빠른 폴더 정리 기능이 추가되었습니다." },
      { "kind": "new", "text": "음성 변환으로 보컬 분리, 피치 변경, 노이즈 감소, 음량 통일 또는 내 라이브러리 음색 사용이 가능합니다." },
      { "kind": "new", "text": "Mozart AI 온라인 음악이 추가되었으며 로그인과 세션 갱신이 재시작 후에도 유지됩니다." },
      { "kind": "improved", "text": "로컬 H3 영상의 베이스·가속기 선택과 시드 제어가 추가되었고 최대 15초 클립을 지원합니다." },
      { "kind": "new", "text": "생성 실측에서 이미지와 영상의 모델 로딩, 샘플링, 총 소요 시간 및 캐시 적중을 확인할 수 있습니다." },
      { "kind": "improved", "text": "시작 시 선택적 라이브러리를 나중에 읽고 모델 상태 요청을 공유하며, 유휴 음성 엔진은 메모리를 반환합니다." },
    ],
    "es": LOCALE_ONLY ? [] : [
      { "kind": "new", "text": "La biblioteca de sonidos añade filtros combinados, sugerencias de búsqueda, sonidos similares y organización de carpetas más ágil." },
      { "kind": "new", "text": "La transformación de voz permite separar voces, cambiar el tono, reducir ruido, igualar volumen o usar una voz de tu biblioteca." },
      { "kind": "new", "text": "Mozart AI incorpora música en línea; el acceso y la renovación de la sesión se conservan tras reiniciar." },
      { "kind": "improved", "text": "El vídeo local H3 añade opciones de base y acelerador, control de semilla y clips de hasta 15 segundos." },
      { "kind": "new", "text": "Las métricas de generación muestran tiempos de imagen y vídeo, incluida la carga del modelo, el muestreo y la caché." },
      { "kind": "improved", "text": "El inicio difiere la carga de contenido opcional, se comparten las peticiones de estado de modelos y los motores de voz inactivos liberan memoria." },
    ],
  },
};

/** -1, 0 or 1 as `a` is older than, the same as or newer than `b` (x.y.z; a pre-release is older than its release). */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const at = v.indexOf('-');
    return { parts: (at < 0 ? v : v.slice(0, at)).split('.').map((n) => Number(n) || 0), pre: at < 0 ? '' : v.slice(at + 1) };
  };
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.parts[i] ?? 0) - (y.parts[i] ?? 0);
    if (d) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return Math.sign(x.pre.localeCompare(y.pre, 'en', { numeric: true }));
}

/** This release's notes when `version` is this release, else null. */
export function releaseNotes(version: string, release: ReleaseNotes = RELEASE): ReleaseNotes | null {
  return compareVersions(release.version, version) === 0 ? release : null;
}

/**
 * 这个版本在某个语言下的说明：本语言的，没有就用英文，再没有就用中文。
 * 按 `.length` 判而不是 `??`：中文-only 构建把别的语言置成空数组（不是 undefined），`[] ?? x` 会停在 [] 上，
 * zh-CN 兜底就永远到不了。
 */
export function notesIn(release: ReleaseNotes, language: Language): ReleaseNote[] {
  const own = release.notes[language];
  if (own?.length) return own;
  const en = release.notes.en;
  if (en?.length) return en;
  const zh = release.notes['zh-CN'];
  return zh?.length ? zh : [];
}

/** Said on the window to show this release's notes again (Settings → About, Developer's preview). */
export const WHATS_NEW_EVENT = 'openfilm:whats-new';
export function showWhatsNew(): void {
  window.dispatchEvent(new CustomEvent(WHATS_NEW_EVENT));
}
