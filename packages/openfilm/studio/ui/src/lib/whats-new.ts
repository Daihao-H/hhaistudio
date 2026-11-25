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
  "version": "1.0.0",
  "date": "2026-11-25",
  "notes": {
    "en": LOCALE_ONLY ? [] : [
      {
        "kind": "new",
        "text": "Studio 1.0 opens on pages for your work: My projects on launch, a new-project dialog that asks for a name and folder first, and shortcut keys and first-run hints on every page."
      },
      {
        "kind": "new",
        "text": "The mixer, scopes and library open as their own windows, so they can sit on a second screen beside the editor."
      },
      {
        "kind": "new",
        "text": "Effect parameters can carry keyframes: a diamond sets one at the playhead, a strip shows every frame, and the preview and an export follow it in time."
      },
      {
        "kind": "new",
        "text": "A keyframe's easing can be a preset or a curve you shape by dragging its two handles; an export samples the curve so it moves as the preview does."
      },
      {
        "kind": "new",
        "text": "New directional blur, vignette and mosaic effects, and AI cutout in the effect catalog — with a preview fallback while its service is not there."
      },
      {
        "kind": "new",
        "text": "Drag the Viewer onto the native Monitor window and back over its slot to dock again, with a snap cue, the same playback state, and button and keyboard ways to do it."
      },
      {
        "kind": "improved",
        "text": "Automatic crossfades work on ordinary adjacent cuts: half-second dissolves and audio crossfades in one undoable edit, leaving existing transitions, authored fades and locked tracks alone."
      },
      {
        "kind": "improved",
        "text": "A project with hours of sound opens and plays: recordings past thirty minutes play as they stream, and their waveforms are drawn."
      },
      {
        "kind": "improved",
        "text": "A talking head exported to 剪映, CapCut, Premiere or Resolve stays one clip with its own sound."
      },
      {
        "kind": "improved",
        "text": "Clips and groups saved in the library keep the @keyframes they play, so they still move where they are put."
      },
      {
        "kind": "improved",
        "text": "Skills added to Favorites stay there after saving, reopening the library or switching projects."
      },
      {
        "kind": "improved",
        "text": "A `--scale` that lands between two pixels writes an even picture, so strict H.264 encoders accept it."
      },
      {
        "kind": "improved",
        "text": "An open project can be renamed again after its agent finishes a turn; a folder still held is refused with what to close."
      },
      {
        "kind": "fixed",
        "text": "Studio: the FX badge opens that clip's effect controls on a left click, and shadows, strokes and inner shadows drawn in CSS are no longer reported as unexported."
      },
      {
        "kind": "fixed",
        "text": "Desktop: DeepSeek Harness installed with npm starts again on Windows, and the openfilm command no longer breaks when an install path contains %."
      },
      {
        "kind": "fixed",
        "text": "Local transcripts and background removal start on Windows."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "Studio 1.0 以工作区页面为家：打开就是「我的项目」，新建项目先问名字与文件夹，每个页面都带快捷键与首次使用提示。"
      },
      {
        "kind": "new",
        "text": "混音台、示波器与素材库可以开成独立窗口，放到第二块屏幕上和编辑器并排。"
      },
      {
        "kind": "new",
        "text": "效果参数可以打关键帧：在播放头按下菱形记下一个，关键帧条列出全部帧，预览与导出都跟着时间动。"
      },
      {
        "kind": "new",
        "text": "关键帧的缓动可以选预设，也可以拖动两个控制点画出自己的曲线；导出会按曲线采样，动起来和预览一致。"
      },
      {
        "kind": "new",
        "text": "新增方向模糊、暗角与马赛克效果，效果目录里多了 AI 抠图——服务还没就绪时用预览降级。"
      },
      {
        "kind": "new",
        "text": "把 Viewer 拖到原生监视器窗口，再拖回原位即可停靠；有吸附提示、播放状态保留，也有按钮和键盘方式。"
      },
      {
        "kind": "improved",
        "text": "相邻剪切可以一键自动交叉淡化：0.5 秒的视频叠化与音频交叉淡化一次撤销完成，已有转场、手工淡入淡出与锁定轨道保持不动。"
      },
      {
        "kind": "improved",
        "text": "几小时录音的项目也能打开和播放：超过三十分钟的声音边播边读，波形照常画出。"
      },
      {
        "kind": "improved",
        "text": "导出到剪映、CapCut、Premiere 或 Resolve 的「人对镜头」片段，仍是一条带原声的剪辑。"
      },
      {
        "kind": "improved",
        "text": "存进素材库的片段与组保留它们播放的 @keyframes，放回去仍在原地动。"
      },
      {
        "kind": "improved",
        "text": "技能加入收藏后，保存、重开素材库或切换项目都不会丢。"
      },
      {
        "kind": "improved",
        "text": "落在两个像素之间的 `--scale` 输出偶数尺寸的画面，严格的 H.264 编码器也收得下。"
      },
      {
        "kind": "improved",
        "text": "打开的项目在智能体做完一轮后可以重新改名；仍被占用的文件夹会被拒绝，并说明该关掉什么。"
      },
      {
        "kind": "fixed",
        "text": "Studio：效果徽章左键直接打开该片段的效果面板；CSS 烘焙的投影、描边与内阴影不再被报成未导出。"
      },
      {
        "kind": "fixed",
        "text": "桌面版：用 npm 装的 DeepSeek Harness 在 Windows 上恢复启动；安装路径含 % 时 openfilm 命令不再出错。"
      },
      {
        "kind": "fixed",
        "text": "本地转写与背景移除可以在 Windows 上用了。"
      }
    ],
    "ja": LOCALE_ONLY ? [] : [
      {
        "kind": "new",
        "text": "Studio 1.0 は作業のためのページから始まります。起動時は「マイプロジェクト」、新規プロジェクトは名前とフォルダーを先に尋ね、各ページにはショートカットキーと初回のヒントがあります。"
      },
      {
        "kind": "new",
        "text": "ミキサー、スコープ、ライブラリは独立したウィンドウで開き、2 台目の画面に置いて編集と並べられます。"
      },
      {
        "kind": "new",
        "text": "エフェクトのパラメーターにキーフレームを打てます。再生ヘッドで菱形を押すと 1 つ記録され、帯にすべてのフレームが並び、プレビューも書き出しも時間に沿って動きます。"
      },
      {
        "kind": "new",
        "text": "キーフレームのイージングはプリセットか、2 つのハンドルをドラッグして作る曲線を選べます。書き出しは曲線をサンプリングし、プレビューと同じ動きになります。"
      },
      {
        "kind": "new",
        "text": "方向ブラー、ビネット、モザイクを追加し、AI 切り抜きをエフェクト一覧に入れました。サービスがない間はプレビューで代わりに表示します。"
      },
      {
        "kind": "new",
        "text": "Viewer をネイティブのモニターウィンドウへドラッグし、元の位置へ戻すとドッキングします。吸着の表示、再生状態の維持、ボタンとキーボードの方法もあります。"
      },
      {
        "kind": "improved",
        "text": "通常の隣接カットで自動クロスフェードが使えます。0.5 秒の映像ディゾルブと音声クロスフェードを 1 回の取り消しで行い、既存のトランジション、設定済みフェード、ロックしたトラックはそのままです。"
      },
      {
        "kind": "improved",
        "text": "数時間の音声を含むプロジェクトも開いて再生できます。30 分を超える音声はストリーミングで再生し、波形も描きます。"
      },
      {
        "kind": "improved",
        "text": "剪映、CapCut、Premiere、Resolve へ書き出したトーキングヘッドは、元の音声を持つ 1 本のクリップのままです。"
      },
      {
        "kind": "improved",
        "text": "ライブラリに保存したクリップとグループは再生する @keyframes を保ち、置いた場所で動き続けます。"
      },
      {
        "kind": "improved",
        "text": "お気に入りに加えたスキルは、保存後も、ライブラリを開き直しても、プロジェクトを切り替えても残ります。"
      },
      {
        "kind": "improved",
        "text": "2 ピクセルの間に落ちる `--scale` は偶数サイズの画像を書き出すので、厳密な H.264 エンコーダーでも受け付けます。"
      },
      {
        "kind": "improved",
        "text": "開いているプロジェクトは、エージェントの作業が終わった後に再び名前を変えられます。まだ使用中のフォルダーは、何を閉じるべきかとともに断ります。"
      },
      {
        "kind": "fixed",
        "text": "Studio: FX バッジの左クリックでそのクリップのエフェクト設定が開き、CSS で描いた影、縁取り、内側の影は未書き出しとして扱われなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "デスクトップ: npm で入れた DeepSeek Harness が Windows で再び起動し、インストール先に % が含まれても openfilm コマンドが壊れません。"
      },
      {
        "kind": "fixed",
        "text": "ローカル文字起こしと背景除去が Windows で動きます。"
      }
    ],
    "ko": LOCALE_ONLY ? [] : [
      {
        "kind": "new",
        "text": "Studio 1.0은 작업 페이지에서 시작합니다. 실행하면 '내 프로젝트'가 열리고, 새 프로젝트는 이름과 폴더를 먼저 묻고, 각 페이지에는 단축키와 첫 사용 안내가 있습니다."
      },
      {
        "kind": "new",
        "text": "믹서, 스코프, 라이브러리는 별도 창으로 열려 두 번째 화면에 두고 편집할 수 있습니다."
      },
      {
        "kind": "new",
        "text": "효과 매개변수에 키프레임을 찍을 수 있습니다. 재생 헤드에서 다이아몬드를 누르면 하나가 기록되고, 띠에 모든 프레임이 보이며, 미리보기와 내보내기가 시간에 따라 움직입니다."
      },
      {
        "kind": "new",
        "text": "키프레임의 이징은 프리셋이나 두 핸들을 끌어 만든 곡선으로 정할 수 있습니다. 내보내기는 곡선을 샘플링해 미리보기와 같게 움직입니다."
      },
      {
        "kind": "new",
        "text": "방향 흐림, 비네트, 모자이크를 추가하고 AI 컷아웃을 효과 목록에 넣었습니다. 서비스가 없을 때는 미리보기로 대신 보여 줍니다."
      },
      {
        "kind": "new",
        "text": "Viewer를 네이티브 모니터 창으로 끌고 원래 자리로 다시 끌면 도킹됩니다. 붙는 표시, 재생 상태 유지, 버튼과 키보드 방법도 있습니다."
      },
      {
        "kind": "improved",
        "text": "일반적인 인접 컷에서 자동 크로스페이드가 됩니다. 0.5초 영상 디졸브와 오디오 크로스페이드를 한 번의 실행 취소로 처리하고, 기존 전환과 직접 만든 페이드, 잠긴 트랙은 그대로 둡니다."
      },
      {
        "kind": "improved",
        "text": "몇 시간 분량의 소리가 있는 프로젝트도 열리고 재생됩니다. 30분이 넘는 소리는 스트리밍으로 재생하고 파형도 그립니다."
      },
      {
        "kind": "improved",
        "text": "캡컷, 프리미어, 리졸브로 내보낸 토킹 헤드는 원래 소리를 가진 하나의 클립으로 남습니다."
      },
      {
        "kind": "improved",
        "text": "라이브러리에 저장한 클립과 그룹은 재생하던 @keyframes를 유지해, 놓은 자리에서 계속 움직입니다."
      },
      {
        "kind": "improved",
        "text": "즐겨찾기에 넣은 스킬은 저장한 뒤에도, 라이브러리를 다시 열거나 프로젝트를 바꿔도 남아 있습니다."
      },
      {
        "kind": "improved",
        "text": "두 픽셀 사이에 떨어지는 `--scale`은 짝수 크기 그림을 써서 엄격한 H.264 인코더도 받아들입니다."
      },
      {
        "kind": "improved",
        "text": "열어 둔 프로젝트는 에이전트의 작업이 끝난 뒤 다시 이름을 바꿀 수 있습니다. 아직 잡고 있는 폴더는 무엇을 닫아야 하는지와 함께 거절합니다."
      },
      {
        "kind": "fixed",
        "text": "Studio: FX 배지 왼쪽 클릭으로 그 클립의 효과 설정이 열리고, CSS로 그린 그림자·테두리·안쪽 그림자는 내보내지 않은 것으로 표시되지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "데스크톱: npm으로 설치한 DeepSeek Harness가 Windows에서 다시 시작되고, 설치 경로에 %가 있어도 openfilm 명령이 깨지지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "로컬 전사와 배경 제거가 Windows에서 동작합니다."
      }
    ],
    "es": LOCALE_ONLY ? [] : [
      {
        "kind": "new",
        "text": "Studio 1.0 se abre en páginas para tu trabajo: Mis proyectos al iniciar, un diálogo de proyecto nuevo que pide nombre y carpeta primero, y atajos y avisos de primera vez en cada página."
      },
      {
        "kind": "new",
        "text": "La mesa de mezclas, los osciloscopios y la biblioteca se abren en su propia ventana y pueden quedar en una segunda pantalla junto al editor."
      },
      {
        "kind": "new",
        "text": "Los parámetros de efecto admiten fotogramas clave: un rombo marca uno en el cabezal, una tira muestra todos y la vista previa y la exportación lo siguen en el tiempo."
      },
      {
        "kind": "new",
        "text": "La suavidad de un fotograma clave puede ser una predefinición o una curva que dibujas arrastrando sus dos tiradores; la exportación muestrea la curva y se mueve como la vista previa."
      },
      {
        "kind": "new",
        "text": "Nuevos efectos de desenfoque direccional, viñeta y mosaico, y recorte con IA en el catálogo, con vista previa de respaldo mientras su servicio no está."
      },
      {
        "kind": "new",
        "text": "Arrastra el Visor a la ventana nativa del Monitor y de vuelta a su sitio para acoplarlo, con aviso de encaje, el mismo estado de reproducción y formas con botones y teclado."
      },
      {
        "kind": "improved",
        "text": "Los fundidos cruzados automáticos funcionan en cortes contiguos normales: disolvencias de medio segundo y cruces de audio en una sola edición deshacible, sin tocar transiciones existentes, fundidos propios ni pistas bloqueadas."
      },
      {
        "kind": "improved",
        "text": "Un proyecto con horas de sonido se abre y se reproduce: lo que pasa de treinta minutos suena mientras se transmite y su forma de onda se dibuja."
      },
      {
        "kind": "improved",
        "text": "Un primer plano exportado a 剪映, CapCut, Premiere o Resolve sigue siendo un solo clip con su propio sonido."
      },
      {
        "kind": "improved",
        "text": "Los clips y grupos guardados en la biblioteca conservan sus @keyframes, así que siguen moviéndose donde se colocan."
      },
      {
        "kind": "improved",
        "text": "Las habilidades añadidas a Favoritos siguen ahí tras guardar, reabrir la biblioteca o cambiar de proyecto."
      },
      {
        "kind": "improved",
        "text": "Un `--scale` que cae entre dos píxeles escribe una imagen de tamaño par, que los codificadores H.264 estrictos aceptan."
      },
      {
        "kind": "improved",
        "text": "Un proyecto abierto se puede renombrar otra vez cuando su agente termina un turno; una carpeta aún en uso se rechaza diciendo qué cerrar."
      },
      {
        "kind": "fixed",
        "text": "Studio: el distintivo FX abre los controles de efecto de ese clip con el clic izquierdo, y las sombras, bordes y sombras interiores dibujadas en CSS ya no se informan como no exportadas."
      },
      {
        "kind": "fixed",
        "text": "Escritorio: DeepSeek Harness instalado con npm vuelve a arrancar en Windows, y el comando openfilm ya no falla si la ruta de instalación contiene %."
      },
      {
        "kind": "fixed",
        "text": "La transcripción local y la eliminación de fondo arrancan en Windows."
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
