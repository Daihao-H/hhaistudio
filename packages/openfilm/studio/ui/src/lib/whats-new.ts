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
  "version": "1.0.13",
  "date": "2026-12-04",
  "notes": {
    "en": LOCALE_ONLY ? [] : [
      { "kind": "fixed", "text": "Volume curves now stay aligned when clips are trimmed or split, and moving a curve point keeps its interpolation." },
      { "kind": "fixed", "text": "Clip-only renders now retain the film's keyframes, so motion and animated effects match the timeline preview." },
      { "kind": "improved", "text": "Dragging audio over the previous clip's tail now creates a same-track crossfade, while small vertical jitter no longer changes tracks." },
      { "kind": "new", "text": "Use Shift+L with the left mouse button on empty timeline space to search sound, and Ctrl+drag to box-select clips." },
      { "kind": "new", "text": "The new Brush tool paints remembered footage in one stroke, deletes clips with the right button, and toggles track mute with a right double-click." },
      { "kind": "new", "text": "A unified keyframe lane now edits transform, speed, volume and effect channels on the timeline, with dragging, easing and a curve editor." },
      { "kind": "new", "text": "The effect library adds highlights, shadows, light and fade controls, plus favorites and recently used filters." },
      { "kind": "improved", "text": "EQ, compressor, gate and limiter are now heard in the live preview as well as the export." },
      { "kind": "new", "text": "The Pen tool draws opacity and volume curves directly above the timeline, with draggable points, interpolation and one-step undo." },
      { "kind": "improved", "text": "The timeline can read existing clip motion keyframes, preparing for unified keyframe editing." },
      { "kind": "improved", "text": "Seed Audio now has a DaVinci-style source and results workbench, with timeline trim/speed sources and automatic backfill at the source clip's first frame." },
    ],
    "zh-CN": [
      { "kind": "fixed", "text": "修复片段裁剪、切割后音量曲线错位，以及拖动曲线点时插值设置丢失的问题。" },
      { "kind": "fixed", "text": "片段独立渲染现在保留影片关键帧，运动和动画效果与时间轴预览一致。" },
      { "kind": "improved", "text": "音频拖到前段尾部现在会自动同轨交叉淡化，轻微纵向抖动也不再误换轨。" },
      { "kind": "new", "text": "时间轴空白处可用 Shift+L+左键搜索音效，用 Ctrl+左键拖拽框选片段。" },
      { "kind": "new", "text": "新增笔刷工具，可一次笔划连续放置记忆素材，右键删除片段，右键双击轨道切换静音。" },
      { "kind": "new", "text": "新增统一关键帧轨，可在时间轴编辑变换、速度、音量和效果通道，支持拖动、缓动与曲线编辑器。" },
      { "kind": "new", "text": "效果库新增高光、阴影、光感、褪色，并支持收藏和最近使用筛选。" },
      { "kind": "improved", "text": "EQ、压缩器、门限和限制器现在在实时预览与导出中均可听见。" },
      { "kind": "new", "text": "新增钢笔工具，可在时间轴上方直接绘制透明度与音量曲线，支持拖点、插值和一步撤销。" },
      { "kind": "improved", "text": "时间轴现已能读取片段运动关键帧，为统一关键帧编辑打好基础。" },
      { "kind": "improved", "text": "Seed Audio 改为达芬奇式来源与结果工作台，支持时间线片段修剪/变速来源，并在生成后自动回填到源片段首帧。" },
    ],
    "ja": LOCALE_ONLY ? [] : [
      { "kind": "fixed", "text": "クリップのトリムや分割後に音量カーブがずれる問題と、カーブのポイント移動時に補間設定が失われる問題を修正しました。" },
      { "kind": "fixed", "text": "クリップ単体のレンダリングでフィルムのキーフレームを保持するようになり、モーションとアニメーション効果がタイムラインプレビューと一致します。" },
      { "kind": "improved", "text": "音声を前のクリップの末尾に重ねると同一トラックでクロスフェードし、小さな垂直の揺れでトラックが変わることもなくなりました。" },
      { "kind": "new", "text": "タイムラインの空白で Shift+L+左クリックによる音效検索、Ctrl+左ドラッグによる範囲選択が使えます。" },
      { "kind": "new", "text": "新しいブラシツールで記憶した素材を連続配置でき、右クリックで削除、右ダブルクリックでトラックのミュートを切り替えられます。" },
      { "kind": "new", "text": "統一キーフレームレーンで変換、速度、音量、エフェクトをタイムライン上で編集でき、ドラッグ、イージング、カーブエディターに対応しました。" },
      { "kind": "new", "text": "エフェクトライブラリにハイライト、シャドウ、光、フェードを追加し、お気に入りと最近使用で絞り込めます。" },
      { "kind": "improved", "text": "EQ、コンプレッサー、ゲート、リミッターがライブプレビューと書き出しの両方で聞けるようになりました。" },
      { "kind": "new", "text": "ペンツールでタイムラインの上に不透明度と音量のカーブを直接描け、ポイントのドラッグ、補間、1回の取り消しに対応しました。" },
      { "kind": "improved", "text": "タイムラインが既存のクリップモーションキーフレームを読み取れるようになり、統一キーフレーム編集の基盤を整えました。" },
      { "kind": "improved", "text": "Seed Audio を DaVinci 風のソース・結果ワークベンチに刷新し、タイムラインのトリムと速度を保持した生成と、元クリップの先頭フレームへの自動差し込みに対応しました。" },
    ],
    "ko": LOCALE_ONLY ? [] : [
      { "kind": "fixed", "text": "클립을 트리밍하거나 분할한 후 볼륨 곡선이 어긋나는 문제와 곡선 지점을 이동할 때 보간 설정이 사라지는 문제를 수정했습니다." },
      { "kind": "fixed", "text": "클립 단독 렌더링이 필름 키프레임을 유지하도록 개선되어 모션과 애니메이션 효과가 타임라인 미리보기와 일치합니다." },
      { "kind": "improved", "text": "오디오를 이전 클립 끝에 겹치면 같은 트랙에서 크로스페이드되고, 작은 수직 흔들림으로 트랙이 바뀌지도 않습니다." },
      { "kind": "new", "text": "타임라인 빈 공간에서 Shift+L+왼쪽 마우스로 음향을 검색하고 Ctrl+왼쪽 드래그로 클립을 범위 선택할 수 있습니다." },
      { "kind": "new", "text": "새 브러시 도구로 기억한 재료를 연속 배치하고, 오른쪽 클릭으로 삭제하며 오른쪽 더블 클릭으로 트랙 음소거를 전환할 수 있습니다." },
      { "kind": "new", "text": "통합 키프레임 레인에서 변형, 속도, 볼륨, 효과 채널을 타임라인에서 편집하고 드래그, 이징, 커브 편집기를 사용할 수 있습니다." },
      { "kind": "new", "text": "효과 라이브러리에 하이라이트, 그림자, 빛, 페이드를 추가하고 즐겨찾기와 최근 사용 필터를 지원합니다." },
      { "kind": "improved", "text": "EQ, 컴프레서, 게이트, 리미터를 실시간 미리보기와 내보내기 모두에서 들을 수 있습니다." },
      { "kind": "new", "text": "펜 도구로 타임라인 위에 불투명도와 음량 커브를 직접 그리고 지점 이동, 보간, 한 번 되돌리기를 사용할 수 있습니다." },
      { "kind": "improved", "text": "타임라인이 기존 클립 모션 키프레임을 읽을 수 있게 되어 통합 키프레임 편집 기반을 마련했습니다." },
      { "kind": "improved", "text": "Seed Audio를 DaVinci 스타일의 소스·결과 워크벤치로 개선하고, 타임라인 트림·속도를 보존한 생성과 원본 클립 첫 프레임 자동 채우기를 지원합니다." },
    ],
    "es": LOCALE_ONLY ? [] : [
      { "kind": "fixed", "text": "Las curvas de volumen permanecen alineadas al recortar o dividir clips, y mover un punto conserva su interpolación." },
      { "kind": "fixed", "text": "El renderizado de un clip ahora conserva los fotogramas clave de la película, de modo que el movimiento y los efectos animados coinciden con la vista previa." },
      { "kind": "improved", "text": "Al arrastrar audio sobre el final del clip anterior ahora se crea un fundido en la misma pista, y las pequeñas oscilaciones verticales ya no cambian de pista." },
      { "kind": "new", "text": "Usa Shift+L con el botón izquierdo en el espacio vacío de la línea de tiempo para buscar sonido y Ctrl+arrastrar para seleccionar clips." },
      { "kind": "new", "text": "La nueva herramienta Pincel coloca material recordado en un trazo, borra clips con el botón derecho y alterna el silencio de la pista con un doble clic derecho." },
      { "kind": "new", "text": "Una carril de fotogramas clave unificado permite editar transformación, velocidad, volumen y efectos en la línea de tiempo, con arrastre, easing y editor de curvas." },
      { "kind": "new", "text": "La biblioteca de efectos añade altas luces, sombras, luz y desvanecido, además de favoritos y usados recientemente." },
      { "kind": "improved", "text": "El EQ, compresor, puerta y limitador ahora se escuchan tanto en la vista previa como en la exportación." },
      { "kind": "new", "text": "La herramienta Pluma dibuja curvas de opacidad y volumen sobre la línea de tiempo, con puntos arrastrables, interpolación y un solo paso para deshacer." },
      { "kind": "improved", "text": "La línea de tiempo ya puede leer los fotogramas clave de movimiento existentes, preparando la edición unificada de fotogramas clave." },
      { "kind": "improved", "text": "Seed Audio ahora tiene un banco de trabajo de fuentes y resultados estilo DaVinci, con recortes y velocidades de la línea de tiempo y relleno automático en el primer fotograma del clip de origen." },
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
