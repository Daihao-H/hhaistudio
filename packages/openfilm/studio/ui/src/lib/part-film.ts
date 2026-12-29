/**
 * A clip whose own file is a compound clip's film — the film of the clips made one (compound.mjs, parts.mjs). It is a
 * compound, not a page of the media pane and not a file that can go missing: the project around it holds it.
 *
 * The film around a compound names it `parts/<name>/film.html`; a film *inside* a compound names another one
 * `../../parts/<name>/film.html` — that part's listing leaves the `parts/` tree out (server.mjs `filesFrom`), so a
 * plain path comparison would call a compound inside a compound a missing file. Both are the same thing here.
 */
export function isPartFilm(src: string | undefined | null): boolean {
  const clean = (src ?? '').replace(/#.*$/, '');
  return /^(?:\.\.\/)*parts\/[^/]+\/film\.html$/.test(clean);
}
