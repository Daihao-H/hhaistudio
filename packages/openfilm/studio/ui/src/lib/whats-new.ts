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
  version: '1.0.2',
  date: '2026-11-29',
  notes: {
    en: LOCALE_ONLY ? [] : [
      { kind: 'improved', text: 'The installer is smaller: the bundled example projects no longer ship, and the examples entry is gone.' },
      { kind: 'new', text: 'Whisper Small ships with the app: subtitles and transcripts work offline after install, with no model download.' },
    ],
    'zh-CN': [
      { kind: 'improved', text: '安装包更小了：随包示例工程已移除，示例入口也已关闭。' },
      { kind: 'new', text: 'Whisper Small 随包安装：装好即可离线转写并生成字幕，无需再下载模型。' },
    ],
    ja: LOCALE_ONLY ? [] : [
      { kind: 'improved', text: 'インストーラーが小さくなりました。同梱のサンプルプロジェクトを削除し、サンプルの入口もなくなりました。' },
      { kind: 'new', text: 'Whisper Small を同梱しました。インストール後はモデルをダウンロードせずにオフラインで文字起こしと字幕を作成できます。' },
    ],
    ko: LOCALE_ONLY ? [] : [
      { kind: 'improved', text: '설치 파일이 작아졌습니다. 함께 제공되던 예시 프로젝트를 삭제하고 예시 입구도 없앴습니다.' },
      { kind: 'new', text: 'Whisper Small이 함께 제공됩니다. 설치 후 모델 다운로드 없이 오프라인으로 전사와 자막 생성이 가능합니다.' },
    ],
    es: LOCALE_ONLY ? [] : [
      { kind: 'improved', text: 'El instalador es más pequeño: los proyectos de ejemplo ya no se incluyen y su entrada ha desaparecido.' },
      { kind: 'new', text: 'Whisper Small se incluye con la app: la transcripción y los subtítulos funcionan sin conexión tras instalar, sin descargar modelos.' },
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
