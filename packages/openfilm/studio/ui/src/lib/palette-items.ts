/**
 * 命令面板的一列（纯函数）：命令、这台电脑上的文件、「选择文件夹」三样排进同一列，键盘在一列里上下走。
 *
 * 口径（用户拍板）：面板不只是跑命令，打上字就同时问本机的 Everything，只列图片、音频、视频；另有一条
 * 「选择文件夹」，把整个文件夹按素材面板自己的导入搬进工程。三类默认全开，关掉的一类不列。
 */
import type { HostSearchHit } from './host';
import type { SearchKind } from './computer-search';

/** 面板里的一条命令：标题、副标题、快捷键，跑起来就是菜单/快捷键跑的那一个。 */
export interface PaletteCommand {
  id: string;
  title: string;
  subtitle?: string;
  shortcut?: string;
  /** Extra words the search matches (English name, previous names). */
  keywords?: string;
  disabled?: boolean;
  hint?: string;
  run: () => void;
}

/** 一列里的一行：命令、本机的文件，或是「选择文件夹」那一下。 */
export type PaletteRow =
  | { row: 'command'; key: string; command: PaletteCommand }
  | { row: 'file'; key: string; hit: HostSearchHit }
  | { row: 'folder'; key: string };

export function filterPaletteCommands(commands: readonly PaletteCommand[], query: string): PaletteCommand[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return [...commands];
  return commands.filter((command) => {
    const hay = `${command.id} ${command.title} ${command.subtitle ?? ''} ${command.keywords ?? ''}`.toLowerCase();
    return tokens.every((token) => hay.includes(token));
  });
}

/** 「选择文件夹」这一行认哪些字：空着时一直显示，打上字只在问的是文件夹时留着。 */
const FOLDER_WORDS = ['folder', 'directory', '文件夹', '目录', 'フォルダ', '폴더', 'carpeta'];

export function folderRowMatches(query: string): boolean {
  const text = query.trim().toLowerCase();
  if (!text) return true;
  return FOLDER_WORDS.some((word) => text.includes(word));
}

/**
 * 排进一列：命令在前（命令少、打上字时匹配的本来就近），「选择文件夹」居中，本机的文件在后。
 * `kinds` 是开着的那几类：关掉的一类不列。`showFolder` 是「选择文件夹」在不在这一列。
 */
export function buildPaletteRows(input: {
  commands: readonly PaletteCommand[];
  query: string;
  hits: readonly HostSearchHit[];
  kinds: readonly SearchKind[];
  showFolder: boolean;
}): PaletteRow[] {
  const rows: PaletteRow[] = filterPaletteCommands(input.commands, input.query)
    .map((command) => ({ row: 'command' as const, key: `command:${command.id}`, command }));
  if (input.showFolder) rows.push({ row: 'folder', key: 'folder' });
  for (const hit of input.hits) {
    if (!hit?.kind || !input.kinds.includes(hit.kind)) continue;
    rows.push({ row: 'file', key: `file:${hit.path}`, hit });
  }
  return rows;
}

/** 有焦点的那一行朝哪走：到头绕回去；一列空着时是 -1。 */
export function moveRowIndex(count: number, active: number, step: number): number {
  if (count <= 0) return -1;
  if (active < 0) return step > 0 ? 0 : count - 1;
  return (active + step + count) % count;
}
