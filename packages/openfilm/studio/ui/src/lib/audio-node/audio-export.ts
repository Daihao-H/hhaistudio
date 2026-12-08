/**
 * What an export is: the container, the rate, the loudness it is brought to, and the name it gets on disk.
 *
 * Kept apart from the popover's drawing so the naming rule can be checked: one clip keeps its own name, and
 * several go out as `名称_序号` (SPEC §4.7).
 */

export const EXPORT_FORMATS = ['wav24', 'wav16', 'mp3', 'flac'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_RATES = [44100, 48000] as const;
export type ExportRate = (typeof EXPORT_RATES)[number];

export const EXPORT_LOUDNESS = [-14, -16] as const;
export type ExportLoudness = (typeof EXPORT_LOUDNESS)[number];

/** The file extension each choice writes. */
export function exportExtension(format: ExportFormat): string {
  return format === 'wav24' || format === 'wav16' ? 'wav' : format;
}

/**
 * The file name a clip's export gets. On its own the clip keeps its name; among several, each takes its place,
 * so two clips with the same name do not write over each other. A name that was only an extension is not left
 * as an empty file name.
 */
export function exportFileName(name: string, index: number, count: number, format: ExportFormat): string {
  const base = name.replace(/\.[^.]+$/, '').trim() || 'audio';
  const serial = count > 1 ? `_${index + 1}` : '';
  return `${base}${serial}.${exportExtension(format)}`;
}

/** The names of a whole batch, in the order the clips are picked. */
export function exportFileNames(names: readonly string[], format: ExportFormat): string[] {
  return names.map((name, index) => exportFileName(name, index, names.length, format));
}
