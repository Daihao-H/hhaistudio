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
  "version": "1.0.12",
  "date": "2026-12-03",
  "notes": {
    "en": LOCALE_ONLY ? [] : [
      { "kind": "new", "text": "The app and its command are now named HHAIStudio and hhai-studio; openfilm still works as an alias." },
      { "kind": "new", "text": "Seed Audio joins the sound library: text to audio, dubbing from a reference voice, and dubbing for a video." },
      { "kind": "fixed", "text": "The icon is the R1 mark again, a black plate with a white waveform, on the desktop, the taskbar, the installer and inside the app." },
    ],
    "zh-CN": [
      { "kind": "new", "text": "应用与命令更名为 HHAIStudio 与 hhai-studio；openfilm 仍可作为别名使用。" },
      { "kind": "new", "text": "音效库新增 Seed Audio：文生音频、参考配音与视频翻配。" },
      { "kind": "fixed", "text": "桌面、任务栏、安装器与应用内图标统一还原为 R1「黑底白波形」。" },
    ],
    "ja": LOCALE_ONLY ? [] : [
      { "kind": "new", "text": "アプリとコマンドの名前が HHAIStudio と hhai-studio になりました。openfilm も別名として使えます。" },
      { "kind": "new", "text": "サウンドライブラリに Seed Audio を追加。テキストから音声、参照音声による吹き替え、動画の吹き替えができます。" },
      { "kind": "fixed", "text": "デスクトップ、タスクバー、インストーラー、アプリ内のアイコンを R1（黒地に白い波形）に戻しました。" },
    ],
    "ko": LOCALE_ONLY ? [] : [
      { "kind": "new", "text": "앱과 명령 이름이 HHAIStudio와 hhai-studio로 바뀌었습니다. openfilm도 별칭으로 계속 사용할 수 있습니다." },
      { "kind": "new", "text": "사운드 라이브러리에 Seed Audio가 추가되었습니다. 텍스트를 음성으로, 참조 음성으로 더빙, 영상 더빙을 지원합니다." },
      { "kind": "fixed", "text": "바탕 화면, 작업 표시줄, 설치 프로그램, 앱 안의 아이콘을 R1(검은 바탕에 흰 파형)으로 되돌렸습니다." },
    ],
    "es": LOCALE_ONLY ? [] : [
      { "kind": "new", "text": "La aplicación y su comando ahora se llaman HHAIStudio y hhai-studio; openfilm sigue funcionando como alias." },
      { "kind": "new", "text": "Seed Audio llega a la biblioteca de sonidos: texto a audio, doblaje con una voz de referencia y doblaje de un vídeo." },
      { "kind": "fixed", "text": "El icono vuelve a ser la marca R1, una placa negra con la onda en blanco, en el escritorio, la barra de tareas, el instalador y dentro de la app." },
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
