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
  version: '1.0.1',
  date: '2026-11-29',
  notes: {
    en: LOCALE_ONLY ? [] : [
      { kind: 'improved', text: 'Opening, scrolling and closing a project is quicker: thumbnails still being drawn for a page that is closed are dropped rather than queued, and a background preview render stops with its page.' },
      { kind: 'improved', text: 'Studio\'s first moments are lighter: imports a crashed run left behind are swept one project at a time, so the first pages open without waiting behind a folder walk.' },
      { kind: 'fixed', text: 'A closed project no longer leaves Studio\'s drawing browser or a preview renderer busy in the background.' },
    ],
    'zh-CN': [
      { kind: 'improved', text: '打开、滚动和关闭项目更流畅：页面关闭后仍在排队的缩略图绘制会直接被丢弃，后台预览渲染也随页面一起停止。' },
      { kind: 'improved', text: 'Studio 启动更轻快：上次异常退出残留的导入改为逐个项目依次清理，首页不再被整盘文件夹扫描拖慢。' },
      { kind: 'fixed', text: '修复关闭项目后，Studio 的绘图浏览器与预览渲染进程仍在后台占用 CPU 的问题。' },
    ],
    ja: LOCALE_ONLY ? [] : [
      { kind: 'improved', text: 'プロジェクトを開く・スクロールする・閉じるのが速くなりました。閉じたページのために待っていたサムネイル描画は破棄され、バックグラウンドのプレビューレンダリングもページとともに停止します。' },
      { kind: 'improved', text: 'Studio の起動直後が軽くなりました。前回異常終了で残ったインポートはプロジェクトごとに順に掃除されるため、最初のページがフォルダ走査を待ちません。' },
      { kind: 'fixed', text: 'プロジェクトを閉じた後も描画ブラウザーとプレビューレンダラーがバックグラウンドで動き続ける問題を修正しました。' },
    ],
    ko: LOCALE_ONLY ? [] : [
      { kind: 'improved', text: '프로젝트를 열고 스크롤하고 닫는 속도가 빨라졌습니다. 닫힌 페이지를 위해 대기하던 미리보기 썸네일 그리기는 버려지고, 백그라운드 미리보기 렌더링도 페이지와 함께 멈춥니다.' },
      { kind: 'improved', text: 'Studio 시작 직후가 가벼워졌습니다. 이전 비정상 종료로 남은 가져오기는 프로젝트 하나씩 차례로 정리되어 첫 페이지가 폴더 검색을 기다리지 않습니다.' },
      { kind: 'fixed', text: '프로젝트를 닫은 뒤에도 그리기 브라우저와 미리보기 렌더러가 백그라운드에서 계속 동작하던 문제를 고쳤습니다.' },
    ],
    es: LOCALE_ONLY ? [] : [
      { kind: 'improved', text: 'Abrir, desplazar y cerrar un proyecto es más rápido: las miniaturas que aún se dibujaban para una página cerrada se descartan en lugar de encolarse, y un render de vista previa en segundo plano se detiene con su página.' },
      { kind: 'improved', text: 'Los primeros segundos de Studio son más ligeros: las importaciones que dejó una ejecución interrumpida se limpian proyecto a proyecto, así las primeras páginas no esperan a un recorrido de carpetas.' },
      { kind: 'fixed', text: 'Un proyecto cerrado ya no deja ocupados en segundo plano el navegador de dibujo ni un renderizador de vista previa de Studio.' },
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
