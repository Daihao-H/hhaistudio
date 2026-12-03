/**
 * The library drawer's categories as the person arranges them in Settings › Advanced (Studio's prefs,
 * `libraryCategories`): their order and which are shown. The media always comes first and is always shown; a category
 * the arrangement does not name (one added since) takes its place in OpenFilm's order. Kept and read by
 * components/library/arrangement (Studio's prefs).
 */

/** The order of every category but the media, and the ones turned off, by name. */
export type LibraryArrangement = { order: string[]; off: string[] };

/** The category that is always first and always shown. */
export const FIRST_CATEGORY = 'media';

/**
 * Categories this build does not offer: their data and code stay (old projects still play), but neither the drawer's
 * tab bar nor Settings › Advanced lists them, so they cannot be turned back on there either.
 *
 * The library's own sounds (`sound`) are hidden: the audio workbenches — AI music (`music`), AI sound effects
 * (`sfx`) and AI voice-over (`voice`) — are the way audio is made here. The sound list stays for old projects.
 *
 * Pictures are made from a picture node's own settings (`image` model service, MOSS-Image): there is no separate AI
 * picture page in the drawer, so `image` is hidden too. `seed-audio` is the Doubao Seed Audio workbench (NEW), one of
 * the drawer's own panels: like the other workbenches it needs no arrangement entry to appear.
 *
 * The film templates (`template`) are hidden in the packaged build (`__HHAI_HIDE_TEMPLATES__`, set by
 * apps/desktop/scripts/release.mjs): their catalog and clips are left out of the installer, so there must be no entry
 * for them. Source and the published library keep both; rebuilding with HHAI_HIDE_TEMPLATES=0 brings them back.
 */
declare const __HHAI_HIDE_TEMPLATES__: boolean | undefined;
const TEMPLATES_HIDDEN = typeof __HHAI_HIDE_TEMPLATES__ !== 'undefined' && __HHAI_HIDE_TEMPLATES__ === true;

export const HIDDEN_CATEGORIES: readonly string[] = TEMPLATES_HIDDEN ? ['sound', 'image', 'template'] : ['sound', 'image'];

/**
 * Every category in the person's order (`all`: OpenFilm's), with whether it is shown: the media first; then the ones
 * the arrangement names, in its order; then the rest where OpenFilm has them.
 */
export function arrangedCategories<C extends string>(all: readonly C[], arranged: LibraryArrangement | null | undefined): { id: C; on: boolean }[] {
  const rest = all.filter((c) => c !== FIRST_CATEGORY && !HIDDEN_CATEGORIES.includes(c));
  const named = [...new Set((arranged?.order ?? []).filter((c): c is C => rest.includes(c as C)))];
  const order = [...named];
  for (const c of rest) {
    if (order.includes(c)) continue;
    /* one not named: after the one before it in OpenFilm's order, else first */
    const before = rest.slice(0, rest.indexOf(c)).reverse().find((b) => order.includes(b));
    order.splice(before ? order.indexOf(before) + 1 : 0, 0, c);
  }
  const off = new Set(arranged?.off ?? []);
  return [
    ...(all.includes(FIRST_CATEGORY as C) ? [{ id: FIRST_CATEGORY as C, on: true }] : []),
    ...order.map((id) => ({ id, on: !off.has(id) })),
  ];
}
