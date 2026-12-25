/**
 * Right-click an element the way a person does.
 *
 * `locator.click({ button: 'right' })` is not enough on every engine: the timeline cancels the pointerdown it takes
 * for a press, and headless Chromium on the Linux runner then never dispatches `contextmenu` at all — the clip's menu
 * never opened there and the track's did instead, so four suites failed on Linux only while passing on Windows. The
 * event is sent to the element itself, which keeps what these tests are about (what the menu holds, and what choosing
 * from it does) the same on every platform. The drop itself is the engine's, not this project's, and a browser a
 * person runs dispatches it.
 *
 * @param {import('playwright-core').Locator} locator
 * @param {{ x?: number, y?: number }} [at] a point inside the element, its middle by default
 */
export async function rightClick(locator, at = {}) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('rightClick: the element has no box to aim at');
  /* A clip's body deliberately leaves a right press to its shown curve (a keyframe), and the clip's
     whole menu lives on the amber info strip at its top — the child a person's pointer actually hits
     at these y values. dispatchEvent does not hit-test, so aim at that strip when there is one. */
  const strip = locator.locator('[data-clip-info-strip]').first();
  const target = (await strip.count()) ? strip : locator;
  await target.dispatchEvent('contextmenu', {
    button: 2,
    buttons: 2,
    clientX: box.x + (at.x ?? box.width / 2),
    clientY: box.y + (at.y ?? box.height / 2),
  });
}
