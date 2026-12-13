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
  "version": "1.1.1",
  "date": "2026-12-13",
  "notes": {
    "en": LOCALE_ONLY ? [] : [
      { "kind": "new", "text": "Music can now be made on this computer with ACE Music V1 Flash: one description gives a whole song or a bed of music — 48 kHz stereo, offline, nothing uploaded. Choose it in the music panel, beside ACE-Step." },
      { "kind": "improved", "text": "A crossfade can be moved as a whole: drag the crossing point left or right along the cut and both fades travel with it in one step." },
      { "kind": "improved", "text": "Crossfade tension has a key of its own: S bows the fade one way, ⇧S the other way; snapping moved to N so the two no longer collide." },
      { "kind": "improved", "text": "The inspector now shows the fade on both sides of a cut with its exact length, at most 10 seconds, and ⇧F hides those fields when the timeline needs the room." },
      { "kind": "improved", "text": "The fade ramps and the band between them stay drawn on the timeline even with the fade controls switched off, so a cut looks the same either way." },
      { "kind": "improved", "text": "Screen recording starts on a region by default; a window recording stays the area it had when it started (the hint no longer follows the window), and when this computer cannot capture system sound the button says so instead of writing a silent track." },
      { "kind": "improved", "text": "The agent's colored cursors now reach the bottom quarter of the timeline, down to 95% of its height." },
    ],
    "zh-CN": [
      { "kind": "new", "text": "音乐生成现在可以在本机用 ACE Music V1 Flash 完成：一句描述就做出整首歌或一段配乐，48 kHz 立体声、离线运行，不上传任何内容。在音乐面板里选它，就在 ACE-Step 旁边。" },
      { "kind": "improved", "text": "交叉淡化可以整体移动：沿剪切点左右拖动交叉点，两侧的淡化会一起跟过去，一步到位。" },
      { "kind": "improved", "text": "淡化的张力有了自己的键：S 往一个方向弯，⇧S 反向；吸附改到 N，两件事不再抢键。" },
      { "kind": "improved", "text": "检查器里能看清剪切点两侧的淡化与准确长度，最长 10 秒；⇧F 可把这些字段收起来，把地方留给时间轴。" },
      { "kind": "improved", "text": "即使把淡化控件关掉，时间轴上的斜披和中间那条带子仍会画出来，剪切点看起来始终一致。" },
      { "kind": "improved", "text": "录屏默认从「区域」开始；窗口录制会按开始那一刻的区域固定下来（提示不再跟着窗口跑）；本机抓不到系统声音时，按钮会直接说明，而不是录出一条无声轨道。" },
      { "kind": "improved", "text": "智能体的彩色光标现在能落到时间轴下部四分之一，最低到 95%，靠后的轨道不会再够不着。" },
    ],
    "ja": LOCALE_ONLY ? [] : [
      { "kind": "new", "text": "このマシン上で ACE Music V1 Flash による音楽生成ができるようになりました。ひとつの説明から 1 曲、または BGM を丸ごと作れます。48 kHz ステレオ、オフラインで、何もアップロードしません。音楽パネルの ACE-Step の隣から選べます。" },
      { "kind": "improved", "text": "クロスフェードをまとめて動かせます。カット上の交点を左右にドラッグすると、両側のフェードが一緒に移動します。" },
      { "kind": "improved", "text": "フェードの強さに専用キーが付きました。S で一方に、⇧S で逆方向に曲がります。スナップは N に移り、キーが衝突しなくなりました。" },
      { "kind": "improved", "text": "インスペクターにカット両側のフェードと正確な長さ（最大 10 秒）が出ます。⇧F でその欄を隠し、タイムラインに場所を空けられます。" },
      { "kind": "improved", "text": "フェードの操作をオフにしても、タイムラインの斜めのランプと間の帯は描かれたままなので、カットの見え方は変わりません。" },
      { "kind": "improved", "text": "画面録画は既定で「範囲」から始まります。ウィンドウ録画は開始した時点の範囲で固定され（ヒントはウィンドウを追いません）、この PC がシステム音声を取得できない場合は、無音トラックを書く代わりにボタンがその旨を伝えます。" },
      { "kind": "improved", "text": "エージェントの色付きカーソルがタイムライン下部の 4 分の 1、高さの 95% まで届くようになり、下のトラックにも届きます。" },
    ],
    "ko": LOCALE_ONLY ? [] : [
      { "kind": "new", "text": "이제 이 컴퓨터에서 ACE Music V1 Flash로 음악을 만들 수 있습니다. 설명 하나로 한 곡이나 배경 음악을 통째로 만들고, 48 kHz 스테레오로 오프라인에서 실행되며 아무것도 업로드하지 않습니다. 음악 패널의 ACE-Step 옆에서 고르세요." },
      { "kind": "improved", "text": "크로스페이드를 통째로 옮길 수 있습니다. 컷 위의 교차점을 좌우로 끌면 양쪽 페이드가 함께 따라옵니다." },
      { "kind": "improved", "text": "페이드 장력에 전용 키가 생겼습니다. S는 한쪽으로, ⇧S는 반대로 휩니다. 스냅은 N으로 옮겨 두 키가 겹치지 않습니다." },
      { "kind": "improved", "text": "인스펙터에서 컷 양쪽의 페이드와 정확한 길이(최대 10초)를 볼 수 있고, ⇧F로 그 항목들을 숨겨 타임라인 자리를 비울 수 있습니다." },
      { "kind": "improved", "text": "페이드 조작을 꺼도 타임라인의 비탈면과 그 사이의 띠는 계속 그려져 컷이 늘 같은 모습으로 보입니다." },
      { "kind": "improved", "text": "화면 녹화는 기본이 ‘영역’입니다. 창 녹화는 시작할 때의 영역으로 고정되고(안내가 창을 따라가지 않습니다), 이 PC가 시스템 소리를 잡을 수 없으면 무음 트랙을 쓰는 대신 버튼이 그렇게 알려 줍니다." },
      { "kind": "improved", "text": "에이전트의 색상 커서가 타임라인 아래 4분의 1, 높이의 95%까지 내려가 아래쪽 트랙에도 닿습니다." },
    ],
    "es": LOCALE_ONLY ? [] : [
      { "kind": "new", "text": "Ya se puede hacer música en este equipo con ACE Music V1 Flash: una descripción genera una canción entera o un fondo musical, en estéreo de 48 kHz y sin conexión; no se sube nada. Elígelo en el panel de música, junto a ACE-Step." },
      { "kind": "improved", "text": "El fundido cruzado se puede mover entero: arrastra el punto de cruce a izquierda o derecha sobre el corte y los dos fundidos lo acompañan en un solo paso." },
      { "kind": "improved", "text": "La tensión del fundido tiene su propia tecla: S la curva en un sentido y ⇧S en el contrario; el ajuste magnético pasó a N para que no choquen." },
      { "kind": "improved", "text": "El inspector muestra el fundido a ambos lados del corte con su longitud exacta, con un máximo de 10 segundos, y ⇧F oculta esos campos cuando la línea de tiempo necesita el espacio." },
      { "kind": "improved", "text": "Las rampas del fundido y la banda intermedia siguen dibujadas aunque los controles estén apagados, así el corte se ve igual en ambos casos." },
      { "kind": "improved", "text": "La grabación de pantalla empieza en «región» por defecto; la grabación de una ventana queda fija en el área que tenía al empezar (el aviso ya no la sigue) y, si este equipo no puede capturar el sonido del sistema, el botón lo dice en lugar de escribir una pista muda." },
      { "kind": "improved", "text": "Los cursores de colores del agente llegan ahora al cuarto inferior de la línea de tiempo, hasta el 95% de su altura." },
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
