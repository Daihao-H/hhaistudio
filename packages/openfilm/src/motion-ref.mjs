/**
 * Shared rule for naming a motion's rendered asset on the timeline.
 * Pure module (no Node or DOM imports) so the desktop main process (`apps/desktop`) and the
 * browser UI (`studio/ui`) use the exact same matcher instead of two drifting regexes.
 *
 * A motion clip's source is its rendered file `assets/motion/<id>.mp4` (extension case-insensitive).
 * Tolerates URL fragments (`#t=...`), query strings, Windows backslashes, file:// URLs and a relative
 * prefix of `../` or `./`. Refuses traversal escaping `assets/motion/`, subfolders inside it, and
 * unrelated same-stem videos elsewhere in `assets/`.
 */
export function motionIdOf(src) {
  if (typeof src !== 'string' || !src) return null;
  const clean = src.trim().split('#')[0].split('?')[0].replaceAll('\\', '/');
  const pieces = clean.split('/');
  for (let a = 0; a + 3 <= pieces.length; a += 1) {
    if (pieces[a].toLowerCase() !== 'assets' || pieces[a + 1].toLowerCase() !== 'motion') continue;
    if (a + 3 !== pieces.length) continue;
    // Before `assets/` allow a normal path prefix or a pure `../`/`./` relative prefix, never both mixed.
    const prefix = pieces.slice(0, a);
    if (!prefix.every((p) => p === '..' || p === '.') && prefix.some((p) => p === '..' || p === '.')) return null;
    const match = /^([a-z0-9]{1,32})\.(?:mp4|mov|webm|m4v)$/i.exec(pieces[a + 2] ?? '');
    if (match) return match[1].toLowerCase();
  }
  return null;
}

/** True when a clip source is a motion's rendered asset. */
export function isMotionAsset(src) {
  return motionIdOf(src) !== null;
}
