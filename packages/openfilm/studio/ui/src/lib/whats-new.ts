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
  "version": "0.6.9",
  "date": "2026-11-23",
  "notes": {
    "en": LOCALE_ONLY ? [] : [
      {
        "kind": "new",
        "text": "Emoji stickers now come inside the app: the whole set is there the moment you install it, offline, on every machine."
      },
      {
        "kind": "improved",
        "text": "The canvas follows the material's own shape: a 16:9 clip gets a 16:9 canvas and a 9:16 clip a 9:16 one, keeping the black bars instead of stretching."
      },
      {
        "kind": "fixed",
        "text": "Placing a built-in static sticker no longer fails with “That is a folder” — it opens the folder and uses what is inside."
      },
      {
        "kind": "improved",
        "text": "WorkBuddy signs in inside the app, and its agent starts without the “stopped as it started without saying why” message."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "表情贴纸随安装包一起提供：装好就全都有，离线可用，换一台机器也不会缺。"
      },
      {
        "kind": "improved",
        "text": "画布跟着素材自己的比例走：16:9 的片子用 16:9 画布，9:16 的用 9:16，保留黑边而不拉伸。"
      },
      {
        "kind": "fixed",
        "text": "放置内置静态贴纸不再报「That is a folder」，会打开目录并取用里面的内容。"
      },
      {
        "kind": "improved",
        "text": "WorkBuddy 可以在应用内登录，智能体启动时不再提示「停在了没说明原因的地方」。"
      }
    ],
    "ja": LOCALE_ONLY ? [] : [
      {
        "kind": "new",
        "text": "絵文字ステッカーがアプリに同梱され、インストールしたその場で全種類がオフラインで使えます。別のパソコンでも欠けません。"
      },
      {
        "kind": "improved",
        "text": "キャンバスは素材の縦横比に合わせます。16:9 の素材は 16:9、9:16 の素材は 9:16 のキャンバスになり、引き伸ばさず黒帯を残します。"
      },
      {
        "kind": "fixed",
        "text": "内蔵の静止ステッカーを置いても「That is a folder」と出なくなり、フォルダーを開いて中身を使います。"
      },
      {
        "kind": "improved",
        "text": "WorkBuddy にアプリ内でサインインでき、エージェント起動時の「理由を告げずに停止しました」という表示が出なくなりました。"
      }
    ],
    "ko": LOCALE_ONLY ? [] : [
      {
        "kind": "new",
        "text": "이모지 스티커가 앱에 함께 들어 있어 설치한 즉시 전부 오프라인으로 쓸 수 있고, 다른 컴퓨터에서도 빠지지 않습니다."
      },
      {
        "kind": "improved",
        "text": "캔버스가 소재의 비율을 따라갑니다. 16:9 소재는 16:9, 9:16 소재는 9:16 캔버스가 되며 늘리지 않고 검은 여백을 남깁니다."
      },
      {
        "kind": "fixed",
        "text": "내장 정적 스티커를 놓을 때 「That is a folder」 오류가 더 이상 나지 않고, 폴더를 열어 안의 내용을 사용합니다."
      },
      {
        "kind": "improved",
        "text": "WorkBuddy에 앱 안에서 로그인할 수 있고, 에이전트를 시작할 때 「이유 없이 멈췄습니다」 안내가 나오지 않습니다."
      }
    ],
    "es": LOCALE_ONLY ? [] : [
      {
        "kind": "new",
        "text": "Los stickers de emoji vienen dentro de la app: están todos desde la instalación, sin conexión y en cualquier equipo."
      },
      {
        "kind": "improved",
        "text": "El lienzo sigue la forma del material: un clip 16:9 recibe un lienzo 16:9 y uno 9:16 un lienzo 9:16, con las bandas negras en vez de estirarlo."
      },
      {
        "kind": "fixed",
        "text": "Colocar un sticker estático integrado ya no falla con «That is a folder»: se abre la carpeta y se toma lo que hay dentro."
      },
      {
        "kind": "improved",
        "text": "WorkBuddy permite iniciar sesión dentro de la app y el agente arranca sin el aviso de que se detuvo sin explicar por qué."
      }
    ]
  }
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
