/**
 * Whether the files the AI page made are still there, so that "加入时间线" can say why it is off instead of failing on
 * the click.
 *
 * A file of the project is looked for in the project's own listing (`GET files`: everything under `assets/`, and the
 * pages); one of Saved is asked of `/api/saved/files/abs`, which answers only for files that are really on disk. When
 * the listing itself cannot be read the file is left unknown (`undefined`), and the button stays offered: a broken
 * listing must not take away a button that would have worked.
 */
import React from 'react';
import { api } from '@/api';

/** A path's file is there (`true`), gone (`false`), or not known yet (`undefined`). */
export type MediaPresence = Readonly<Record<string, boolean | undefined>>;

export function useMediaPresence(projectId: string | null | undefined, paths: readonly (string | null | undefined)[]): MediaPresence {
  /* one key for the set: a new array of the same paths is not a new question */
  const key = paths.filter((one): one is string => Boolean(one)).join('\u0000');
  const [present, setPresent] = React.useState<MediaPresence>({});

  React.useEffect(() => {
    const wanted = [...new Set(key ? key.split('\u0000') : [])];
    if (!projectId || !wanted.length) { setPresent({}); return undefined; }
    let live = true;
    void (async () => {
      const found: Record<string, boolean> = {};
      const here = wanted.filter((one) => !one.startsWith('saved/'));
      const kept = wanted.filter((one) => one.startsWith('saved/'));
      if (here.length) {
        try {
          const listing = await api.files(projectId);
          const there = new Set([...listing.files.map((one) => one.path), ...listing.pages.map((one) => one.path)]);
          for (const one of here) found[one] = there.has(one);
        } catch {
          /* the listing did not answer: these are left unknown, not called gone */
        }
      }
      if (kept.length) {
        try {
          const res = await fetch('/api/saved/files/abs', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths: kept }),
          });
          const body = res.ok ? await res.json() as { files?: Record<string, string | null> } : null;
          for (const one of kept) found[one] = Boolean(body?.files?.[one]);
        } catch {
          /* as above: unknown, so the button is still offered */
        }
      }
      if (live) setPresent(found);
    })();
    return () => { live = false; };
  }, [projectId, key]);

  return present;
}
