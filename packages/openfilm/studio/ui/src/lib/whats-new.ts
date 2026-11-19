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
  "version": "0.5.0",
  "date": "2026-11-19",
  "notes": {
    "en": LOCALE_ONLY ? [] : [
      {
        "kind": "new",
        "text": "The CUDA runtime is downloaded on demand: on a computer with an NVIDIA card the right build is matched, downloaded and checked, and the installer itself is much smaller."
      },
      {
        "kind": "new",
        "text": "Automatic updates: the app checks for a new version after it starts, with download checks, release notes and forced updates when one is required."
      },
      {
        "kind": "improved",
        "text": "A CUDA runtime that fails to start falls back to DML/Vulkan and then to CPU, and the status card always says which one is in use."
      },
      {
        "kind": "improved",
        "text": "Downloads resume after an interruption, refuse to start without disk space, and are checked by SHA-256; a failed check leaves no half file behind."
      },
      {
        "kind": "fixed",
        "text": "Runtime logs are kept in runtime.log, and the status card exports them as a diagnostics file in one click."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "CUDA 运行期改为按需下载：在有 NVIDIA 显卡的电脑上自动匹配架构、下载并校验，主安装包体积大幅减小。"
      },
      {
        "kind": "new",
        "text": "新增自动更新：启动后自动检查新版本，支持下载校验、更新说明与必要的强制更新。"
      },
      {
        "kind": "improved",
        "text": "CUDA 初始化失败会依次降级到 DML / Vulkan 与 CPU，状态卡片始终标明当前使用的后端。"
      },
      {
        "kind": "improved",
        "text": "下载支持断点续传、磁盘空间预检查与 SHA-256 校验；校验失败不会留下半截文件。"
      },
      {
        "kind": "fixed",
        "text": "运行期日志集中写入 runtime.log，可在状态卡片一键导出诊断文件。"
      }
    ],
    "ja": LOCALE_ONLY ? [] : [
      {
        "kind": "new",
        "text": "CUDA ランタイムを必要時にダウンロードする方式に変更しました。NVIDIA グラフィックカードではアーキテクチャに合うビルドを自動で選び、ダウンロードと検証を行います。インストーラーは大幅に小さくなりました。"
      },
      {
        "kind": "new",
        "text": "自動更新を追加しました。起動後に新しいバージョンを確認し、ダウンロードの検証、更新内容の表示、必要な場合の強制更新に対応します。"
      },
      {
        "kind": "improved",
        "text": "CUDA の初期化に失敗した場合は DML / Vulkan、次に CPU へ自動的に切り替え、ステータスカードに使用中のバックエンドを表示します。"
      },
      {
        "kind": "improved",
        "text": "ダウンロードは中断後の再開、空き容量の事前確認、SHA-256 検証に対応しました。検証に失敗しても不完全なファイルは残りません。"
      },
      {
        "kind": "fixed",
        "text": "実行時のログを runtime.log にまとめ、ステータスカードから診断ファイルとして書き出せるようにしました。"
      }
    ],
    "ko": LOCALE_ONLY ? [] : [
      {
        "kind": "new",
        "text": "CUDA 런타임을 필요할 때 내려받도록 바꿨습니다. NVIDIA 그래픽 카드가 있는 컴퓨터에서는 아키텍처에 맞는 빌드를 자동으로 골라 내려받고 검증하며, 설치 파일은 크게 작아졌습니다."
      },
      {
        "kind": "new",
        "text": "자동 업데이트를 추가했습니다. 시작 후 새 버전을 확인하고, 다운로드 검증과 업데이트 안내, 필요한 경우 강제 업데이트를 지원합니다."
      },
      {
        "kind": "improved",
        "text": "CUDA 초기화에 실패하면 DML / Vulkan, 그다음 CPU로 자동 전환하며 상태 카드에 현재 백엔드를 표시합니다."
      },
      {
        "kind": "improved",
        "text": "다운로드는 중단 후 이어받기, 디스크 공간 사전 확인, SHA-256 검증을 지원합니다. 검증에 실패해도 불완전한 파일이 남지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "실행 로그를 runtime.log에 모아 상태 카드에서 진단 파일로 한 번에 내보낼 수 있습니다."
      }
    ],
    "es": LOCALE_ONLY ? [] : [
      {
        "kind": "new",
        "text": "El tiempo de ejecución de CUDA se descarga bajo demanda: en un equipo con tarjeta NVIDIA se elige, descarga y verifica la compilación adecuada, y el instalador es mucho más pequeño."
      },
      {
        "kind": "new",
        "text": "Actualizaciones automáticas: la aplicación comprueba si hay una versión nueva al iniciarse, con verificación de la descarga, notas de la versión y actualizaciones forzadas cuando son necesarias."
      },
      {
        "kind": "improved",
        "text": "Si el tiempo de ejecución de CUDA no arranca, se usa DML / Vulkan y después CPU; la tarjeta de estado siempre indica cuál está en uso."
      },
      {
        "kind": "improved",
        "text": "Las descargas se reanudan tras una interrupción, no empiezan sin espacio en disco y se comprueban con SHA-256; si la comprobación falla no queda ningún archivo a medias."
      },
      {
        "kind": "fixed",
        "text": "Los registros de ejecución se guardan en runtime.log y la tarjeta de estado los exporta como archivo de diagnóstico con un clic."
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
