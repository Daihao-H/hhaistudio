/**
 * E-10b/E-10d: the effect CSS an export bakes into the picture, as a stylesheet.
 *
 * One composer for every picture path: a render injects it into the tabs drawing the frames (render.mjs), and an export
 * of stills, a poster or slides injects it into the tab drawing those (studio/server/exports.mjs). The patch is computed
 * by the one composer the editor previews with (composeFxCss, studio/ui/src/lib/effects), so there is no second
 * implementation here to drift.
 *
 * Pure and synchronous so it can be tested without a browser.
 * @param {readonly { clipId: string, set: Record<string, string | null> }[] | undefined} patches
 */
export function cssTextOfEffects(patches) {
  if (!patches?.length) return '';
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const rules = [];
  for (const patch of patches) {
    if (!patch?.clipId) continue;
    const decls = Object.entries(patch.set ?? {})
      /* only simple CSS identifiers and single declarations: the patch comes from our own composer, but a malformed
         value must never be able to close the rule and smuggle in another one. */
      .filter(([prop]) => /^-{0,2}[a-zA-Z][\w-]*$/.test(prop))
      .filter(([, value]) => value == null || !/[;{}]/.test(String(value)))
      .map(([prop, value]) => value == null ? `${prop}: revert !important` : `${prop}: ${String(value)} !important`);
    if (decls.length) rules.push(`[id="${esc(patch.clipId)}"] { ${decls.join('; ')} }`);
  }
  return rules.join('\n');
}
