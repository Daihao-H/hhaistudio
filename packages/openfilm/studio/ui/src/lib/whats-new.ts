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
  "version": "1.1.0",
  "date": "2026-12-10",
  "notes": {
    "en": LOCALE_ONLY ? [] : [
      { "kind": "new", "text": "The desktop now bundles the Tools3000 screen recorder worker; a test recording writes an MP4 plus the timeline and cursor/click data." },
      { "kind": "improved", "text": "Premiere Pro's and Final Cut Pro's keyboard schemes now cover every new timeline tool; custom schemes still save and reset as before." },
      { "kind": "fixed", "text": "Exports now go into each project's own `exports` folder instead of a separate folder picked every time; a folder remembered from an older version is ignored." },
      { "kind": "new", "text": "The effect library adds seven effects — Ripple, Grain, Scanlines, Light leak, Posterize, Duotone and Negate — with the preview and the export using the same effect." },
      { "kind": "improved", "text": "Undo and redo now cover every edit Studio writes — keyframes, effects, layers, transitions, placement, alignment, templates, timeline trims, fades, speed, captions, tracks and more — and stay closed while the agent is writing." },
      { "kind": "fixed", "text": "The agent's colored cursors are back while it rewrites the timeline; Settings › Advanced turns them on or off and picks 1 to 6, and they never change the edit." },
      { "kind": "improved", "text": "On computers set to save memory, the preview now switches itself to 540p proxies at half resolution and says why; Settings › Performance restores it in one click, and exports stay full quality." },
      { "kind": "improved", "text": "Every parameter on the effect cards is now checked to change both the preview and the export (25 effects, 82 parameters), so a control cannot silently do nothing." },
      { "kind": "fixed", "text": "Box-selecting clips on empty timeline space, and Ctrl-clicking there to search sound, are back." },
      { "kind": "improved", "text": "An old project's graphic layers can now be migrated into the scene channel explicitly and repeatably, keeping layers, keyframes, defaults and fades; opening a project still never migrates on its own." },
      { "kind": "improved", "text": "The animation model now reserves extension points for a track's volume and opacity lines and a clip's motion path, and documents that neither is implemented yet; clip-level keyframes are unchanged." },
    ],
    "zh-CN": [
      { "kind": "new", "text": "桌面端已内置 Tools3000 屏幕录制 Worker，一次测试录制会生成 MP4，以及时间轴和光标/点击数据。" },
      { "kind": "improved", "text": "Premiere Pro 与 Final Cut Pro 快捷键方案现已覆盖所有新的时间轴工具，自定义方案仍可保存和重置。" },
      { "kind": "fixed", "text": "导出改为进入每个工程自己的 `exports` 文件夹，不再需要每次单独选目录；旧版本记住的目录会被忽略。" },
      { "kind": "new", "text": "效果库新增涟漪、颗粒、扫描线、漏光、色调分离、双色调和反相 7 个效果，预览与导出使用同一套效果。" },
      { "kind": "improved", "text": "撤销/重做现已覆盖 Studio 的每一种编辑——关键帧、效果、图层、转场、放置、对齐、模板、时间轴裁剪、淡化、变速、字幕、轨道等；智能体写入期间仍会关闭。" },
      { "kind": "fixed", "text": "智能体改写时间轴时的彩色光标已恢复；设置 › 高级可开关并选择 1–6 个光标，仅用于显示，不会改动编辑。" },
      { "kind": "improved", "text": "在已设为省内存的电脑上，预览会自动降到 540p 代理和一半绘制分辨率，并说明原因；设置 › 性能里可一键恢复，导出仍保持原画质。" },
      { "kind": "improved", "text": "效果卡上的每个参数都会校验是否同时影响预览与导出（25 个效果、82 个参数），不会再出现控件看似无效的情况。" },
      { "kind": "fixed", "text": "时间轴空白处的框选片段，以及 Ctrl+左键打开声音搜索，都已恢复。" },
      { "kind": "improved", "text": "旧工程的图形图层现在可以显式、重复地迁移到场景通道，图层、关键帧、默认值和淡化都会保留；打开旧工程仍不会自动迁移。" },
      { "kind": "improved", "text": "动画模型已为轨道音量/不透明度控制线和片段空间运动路径预留扩展点，并明确标注尚未实现；片段级关键帧保持不变。" },
    ],
    "ja": LOCALE_ONLY ? [] : [
      { "kind": "new", "text": "デスクトップに Tools3000 の画面録画 Worker を同梱しました。テスト録画では MP4 とタイムライン、カーソル/クリックのデータを書き出します。" },
      { "kind": "improved", "text": "Premiere Pro と Final Cut Pro のキーボードスキームが新しいタイムライントゥールをすべてカバーしました。カスタムスキームの保存とリセットはこれまでどおりです。" },
      { "kind": "fixed", "text": "書き出し先が各プロジェクト内の `exports` フォルダーになり、毎回フォルダーを選ぶ必要がなくなりました。旧バージョンが覚えていたフォルダーは無視されます。" },
      { "kind": "new", "text": "エフェクトライブラリにリップル、グレイン、スキャンライン、ライトリーク、ポスタライズ、デュオトーン、ネガの 7 種類を追加しました。プレビューと書き出しは同じエフェクトを使います。" },
      { "kind": "improved", "text": "元に戻す/やり直しが Studio のすべての編集をカバーしました。キーフレーム、エフェクト、レイヤー、トランジション、配置、整列、テンプレート、タイムラインのトリム、フェード、速度、字幕、トラックなどが対象で、エージェント書き込み中は従来どおり閉じられます。" },
      { "kind": "fixed", "text": "エージェントがタイムラインを書き換えるときの色付きカーソルが戻りました。設定 › 詳細でオン/オフと 1〜6 個のカーソル数を選べ、表示のみで編集には影響しません。" },
      { "kind": "improved", "text": "メモリ節約が設定された PC では、プレビューが 540p プロキシと半分の描画解像度に自動で切り替わり、理由も表示されます。設定 › パフォーマンスから一発で元に戻せ、書き出しは元の画質のままです。" },
      { "kind": "improved", "text": "エフェクトカードの全パラメータが、プレビューと書き出しの両方に効くかを検証されるようになりました（25 エフェクト、82 パラメータ）。効かないように見えるコントロールは残りません。" },
      { "kind": "fixed", "text": "タイムラインの空白部分での範囲選択と、Ctrl+左クリックでのサウンド検索が戻りました。" },
      { "kind": "improved", "text": "古いプロジェクトのグラフィックレイヤーを、明示的かつ繰り返し可能な操作でシーンチャンネルへ移行できるようになりました。レイヤー、キーフレーム、未設定の既定値、フェードはそのまま保持され、プロジェクトを開くだけでは自動移行しません。" },
      { "kind": "improved", "text": "アニメーションモデルに、トラックの音量/不透明度ラインとクリップの空間モーションパスの拡張ポイントを用意し、未実装であることを明記しました。クリップ単位のキーフレームは変わりません。" },
    ],
    "ko": LOCALE_ONLY ? [] : [
      { "kind": "new", "text": "데스크톱에 Tools3000 화면 녹화 Worker가 포함되었습니다. 테스트 녹화는 MP4와 타임라인, 커서/클릭 데이터를 생성합니다." },
      { "kind": "improved", "text": "Premiere Pro와 Final Cut Pro 키보드 체계가 모든 새 타임라인 도구를 지원합니다. 사용자 지정 체계는 이전처럼 저장하고 초기화할 수 있습니다." },
      { "kind": "fixed", "text": "내보내기가 각 프로젝트의 `exports` 폴더로 저장되어 매번 폴더를 고를 필요가 없습니다. 이전 버전이 기억하던 폴더는 무시됩니다." },
      { "kind": "new", "text": "효과 라이브러리에 리플, 그레인, 스캔라인, 라이트 리크, 포스터라이즈, 듀오톤, 네거티브 7가지 효과를 추가했습니다. 미리보기와 내보내기가 같은 효과를 사용합니다." },
      { "kind": "improved", "text": "실행 취소/다시 실행이 Studio의 모든 편집을 지원합니다. 키프레임, 효과, 레이어, 전환, 배치, 정렬, 템플릿, 타임라인 트리밍, 페이드, 속도, 자막, 트랙 등이 포함되며 에이전트가 쓰는 동안에는 이전처럼 닫힙니다." },
      { "kind": "fixed", "text": "에이전트가 타임라인을 다시 쓸 때 표시되는 색상 커서가 돌아왔습니다. 설정 › 고급에서 켜고 끄거나 1–6개로 설정할 수 있으며 표시 전용이라 편집에는 영향을 주지 않습니다." },
      { "kind": "improved", "text": "메모리 절약이 설정된 컴퓨터에서는 미리보기가 540p 프록시와 절반 해상도로 자동 전환되고 이유가 표시됩니다. 설정 › 성능에서 한 번에 복원할 수 있으며 내보내기는 원본 화질을 유지합니다." },
      { "kind": "improved", "text": "효과 카드의 모든 매개변수가 미리보기와 내보내기 모두에 영향을 주는지 검증됩니다(효과 25개, 매개변수 82개). 아무 동작도 하지 않는 것처럼 보이는 컨트롤은 남지 않습니다." },
      { "kind": "fixed", "text": "타임라인 빈 공간에서의 범위 선택과 Ctrl+왼쪽 클릭 사운드 검색이 돌아왔습니다." },
      { "kind": "improved", "text": "이전 프로젝트의 그래픽 레이어를 명시적이고 반복 가능한 방식으로 장면 채널로 마이그레이션할 수 있습니다. 레이어, 키프레임, 설정하지 않은 기본값, 페이드가 그대로 유지되며 프로젝트를 열기만 해서는 자동 마이그레이션되지 않습니다." },
      { "kind": "improved", "text": "애니메이션 모델에 트랙 볼륨/불투명도 라인과 클립 공간 모션 경로를 위한 확장 지점을 마련하고 아직 구현되지 않았음을 명시했습니다. 클립 수준 키프레임은 그대로입니다." },
    ],
    "es": LOCALE_ONLY ? [] : [
      { "kind": "new", "text": "El escritorio ahora incluye el Worker de grabación de pantalla de Tools3000; una grabación de prueba genera un MP4 y los datos de línea de tiempo y cursor/clics." },
      { "kind": "improved", "text": "Los esquemas de teclado de Premiere Pro y Final Cut Pro ya cubren todas las herramientas nuevas de la línea de tiempo; los esquemas personalizados se guardan y se restablecen como antes." },
      { "kind": "fixed", "text": "Las exportaciones van ahora a la carpeta `exports` de cada proyecto, sin elegir una carpeta cada vez; se ignora la carpeta recordada por una versión anterior." },
      { "kind": "new", "text": "La biblioteca de efectos añade siete efectos: Ripple, Grain, Scanlines, Light leak, Posterize, Duotone y Negate. La vista previa y la exportación usan el mismo efecto." },
      { "kind": "improved", "text": "Deshacer y rehacer ahora cubren todas las ediciones de Studio: fotogramas clave, efectos, capas, transiciones, colocación, alineación, plantillas, recortes de la línea de tiempo, fundidos, velocidad, subtítulos, pistas y más; siguen cerrados mientras el agente escribe." },
      { "kind": "fixed", "text": "Vuelven los cursores de colores del agente mientras reescribe la línea de tiempo; Ajustes › Avanzado permite activarlos o desactivarlos y elegir de 1 a 6, y solo afectan a la visualización." },
      { "kind": "improved", "text": "En equipos configurados para ahorrar memoria, la vista previa pasa automáticamente a proxies de 540p y a la mitad de resolución, mostrando el motivo. Se restaura con un clic en Ajustes › Rendimiento y la exportación mantiene la calidad original." },
      { "kind": "improved", "text": "Cada parámetro de las tarjetas de efectos se comprueba para que afecte tanto a la vista previa como a la exportación (25 efectos, 82 parámetros), así que ningún control queda sin efecto." },
      { "kind": "fixed", "text": "Vuelven la selección por recuadro en el espacio vacío de la línea de tiempo y la búsqueda de sonido con Ctrl+clic." },
      { "kind": "improved", "text": "Los proyectos antiguos pueden migrar sus capas gráficas al canal de escena de forma explícita y repetible, conservando capas, fotogramas clave, valores predeterminados y fundidos; abrir un proyecto sigue sin migrar nada automáticamente." },
      { "kind": "improved", "text": "El modelo de animación reserva puntos de extensión para las líneas de volumen/opacidad de pista y la ruta de movimiento espacial del clip, y documenta que aún no están implementadas; los fotogramas clave de clip no cambian." },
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
