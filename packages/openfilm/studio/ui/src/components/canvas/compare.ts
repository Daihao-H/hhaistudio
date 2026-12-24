/**
 * 画布上的「前后对比」: one switch for the whole canvas, remembered between launches.
 *
 * After a node has made a picture out of another picture — the upscaler, and the image node's own editing — the node
 * can show the two with a divider between them (CompareSlider) instead of only what came out. Whether that is what a
 * node shows by default is the person's own choice: it is asked once here and kept, so a picture that is worked over
 * again and again is looked at the same way every time without asking again.
 */
import React from 'react';

const KEY = 'openfilm.canvas.compare';

const read = (): boolean => {
  try {
    const stored = localStorage.getItem(KEY);
    /* no choice of their own yet: the comparison is the default, since a thing made from a picture is best judged
       against that picture */
    return stored === null ? true : stored === '1';
  } catch {
    return true;
  }
};

let current = read();
const listeners = new Set<(on: boolean) => void>();

/** Whether a node shows the comparison by default (the person's last choice, or on before there was one). */
export const compareShown = (): boolean => current;

/** Choose it, here and in every node on the canvas. */
export function setCompareShown(on: boolean): void {
  current = on;
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* for this launch only */ }
  for (const listener of listeners) listener(on);
}

/** The switch, as a node reads it: the value now, and a way to set it that every node hears. */
export function useCompareShown(): [boolean, (on: boolean) => void] {
  const [on, setOn] = React.useState(current);
  React.useEffect(() => {
    listeners.add(setOn);
    /* read again on mount: another window may have changed it while this one was away */
    setOn(current);
    return () => { listeners.delete(setOn); };
  }, []);
  return [on, setCompareShown];
}
