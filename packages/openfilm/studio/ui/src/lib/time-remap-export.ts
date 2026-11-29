import type { ClipTimeRemap } from '../../../../src/time-remap.mjs';
import { remapGeometry } from './time-remap-overlay.ts';

const escapeXml = (value: string) => value.replace(/[<>&"']/g, (char) => ({
  '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
}[char]!));

export function timeRemapThumbnailSvg(
  remap: ClipTimeRemap,
  sourceLength: number,
  outDuration?: number,
  label = 'Time Remap',
): string {
  const geometry = remapGeometry(remap, 480, 180, sourceLength, outDuration);
  const plot = geometry.plot;
  const grid = [0.25, 0.5, 0.75].flatMap((part) => [
    `<line x1="${plot.left + plot.width * part}" y1="${plot.top}" x2="${plot.left + plot.width * part}" y2="${plot.top + plot.height}" stroke="#30343b" stroke-dasharray="3 5"/>`,
    `<line x1="${plot.left}" y1="${plot.top + plot.height * part}" x2="${plot.left + plot.width}" y2="${plot.top + plot.height * part}" stroke="#30343b" stroke-dasharray="3 5"/>`,
  ]).join('');
  const points = geometry.points.map((point) => (
    `<circle data-remap-thumbnail-point="${escapeXml(point.id)}" cx="${point.x}" cy="${point.y}" r="3.5" fill="#f7f8fa" stroke="#111318" stroke-width="1.5"/>`
  )).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="180" viewBox="0 0 480 180" role="img" aria-label="${escapeXml(label)}">`
    + `<rect width="480" height="180" rx="10" fill="#15171c"/>`
    + `<text x="18" y="24" fill="#f7f8fa" font-family="sans-serif" font-size="13">${escapeXml(label)}</text>`
    + `<text x="462" y="24" text-anchor="end" fill="#9ba3af" font-family="sans-serif" font-size="11">${geometry.duration.toFixed(2)} s output · ${sourceLength.toFixed(2)} s source</text>`
    + `<rect x="${plot.left}" y="${plot.top}" width="${plot.width}" height="${plot.height}" fill="#101216" stroke="#3b4049"/>`
    + grid
    + `<path data-remap-thumbnail-path="" d="${geometry.path}" fill="none" stroke="#f7f8fa" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
    + points
    + `<text x="18" y="170" fill="#9ba3af" font-family="sans-serif" font-size="10">Source time ↑</text>`
    + `<text x="462" y="170" text-anchor="end" fill="#9ba3af" font-family="sans-serif" font-size="10">Output time → · slope = speed</text>`
    + '</svg>';
}

export async function downloadTimeRemapThumbnail(
  remap: ClipTimeRemap,
  sourceLength: number,
  outDuration?: number,
  label = 'Time Remap',
): Promise<void> {
  const svg = timeRemapThumbnailSvg(remap, sourceLength, outDuration, label);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('Could not rasterize time-remap curve'));
      image.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 360;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((value) => value ? resolve(value) : reject(new Error('Could not encode time-remap curve')), 'image/png');
    });
    const pngUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = pngUrl;
    link.download = 'time-remap.png';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(pngUrl), 1000);
  } finally {
    URL.revokeObjectURL(url);
  }
}
