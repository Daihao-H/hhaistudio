/**
 * The Projects popover (the top bar's Projects button; with the app's tabs, their `+`, and the window with no tab open):
 * a large centered dialog to switch project, start one, open a folder, get a film from GitHub, rename, delete, or
 * file projects in folders of the list; or, switched to "Examples", to start from an example (ExamplesGallery). Its
 * projects are ProjectsView; this file holds the data and actions.
 *
 * Studio's projects are folders on disk: deleting one moves its folder to the system's Trash. One whose folder or film
 * file is gone (`missing`) cannot be opened; it can be located (the folder it is in now) or taken off the list,
 * preserving any remaining files.
 *
 * A folder is picked with the app's own dialog where there is an app (lib/host.ts `folders`), else with Studio's
 * folder browser; one without a film is opened only once the person agrees to start a film in it.
 *
 *   GET /api/projects → { projects }; POST /api/projects { name } | { path } → { project };
 *   PATCH /api/projects/:id { name } → { project } (renames the folder); DELETE /api/projects/:id (to the Trash);
 *   the list's folders: see lib/project-folders.ts
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';
import { api, ApiError, LIBRARY_EVENT } from '@/api';
import { recycleRefusalOf, recycleRefusalWords, type RecycleRefusal } from '@/lib/recycle';
import { useT } from '@/i18n';
import { folderApi, folderCounts, folderTrail, newProjectIn, type ProjectFolder } from '@/lib/project-folders';
import { stillThere } from '@/lib/project-delete';
import { studioHost } from '@/lib/host';
import { SourceError, sourcesApi, type Example } from '@/lib/project-sources';
import { FOCUS_REFRESH_MS, LIST_WAIT_MS, loadRetryDelay, within } from '@/lib/projects-page';
import { readLastSubtitleStyle } from '@/lib/subtitles';
import { Card, CardActions, CardButton } from './Card';
import { ConfirmDialog } from './ConfirmDialog';
import { ProjectsView, type LibraryProject } from './ProjectsView';
import { FolderBrowserDialog, GitHubDialog } from './ProjectSources';
import { ExamplesGallery, type ExamplePart } from './ExamplesGallery';
import { ProjectCoverContext, posterUrl, useProjectCover } from './ProjectCover';
import { LARGE_DIALOG_SIZE } from './dialog-chrome';


/* each card's picture: its own cover, else the film's middle frame, drawn by Studio (cached until film.html changes);
   none for a project whose folder is gone (its card shows its color) */
const posterOf = (p: LibraryProject) => (p.missing ? undefined : posterUrl(p));

/** The reasons a creation can fail for, each said in the person's language (`projects.create.error.*`, `.hint.*`). */
const CREATE_REASONS = new Set(['permission', 'no-space', 'exists', 'busy', 'missing-path', 'readonly']);
/** What a failed creation said, as the dialog acts on it. */
type CreateFailure = { reason: string; message: string; code?: string; path?: string; hint?: string };

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

function useProjectLibrary(open: boolean) {
  const t = useT();
  const [projects, setProjects] = React.useState<LibraryProject[]>([]);
  const [folders, setFolders] = React.useState<ProjectFolder[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  /** the list could not be read (Studio refused, or did not answer in time): said, with a way to try again */
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [tries, setTries] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const errorTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => { if (errorTimer.current) clearTimeout(errorTimer.current); }, []);

  const flash = React.useCallback((message: string) => {
    setError(message);
    if (errorTimer.current) clearTimeout(errorTimer.current);
    errorTimer.current = setTimeout(() => setError(null), 4000);
  }, []);

  /* Read on open and when coming back to it (focus, shown again), as returning from Finder. External changes need no
     app restart, and a slow refresh never overlaps the next one or hides the list already shown. A read that fails
     for a moment (Studio starting or restarting, a security program holding a file) is tried again a few times before
     the page says it could not load the list: opening the app must not greet the person with an error. Opening a card
     checks that project again (openListed). */
  React.useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    let loading = false;
    let attempt = 0;
    /** when the list was last read well: a window focus right after it does not read it again */
    let readAt = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let stop: AbortController | null = null;
    setLoadFailed(false);
    const refresh = () => {
      if (!alive || loading) return;
      loading = true;
      stop = new AbortController();
      const { signal } = stop;
      void Promise.all([
        within(api.projects(signal), LIST_WAIT_MS),
        /* the folders only group the list: not being able to read them leaves the projects as they are */
        within(folderApi.list(signal), LIST_WAIT_MS).catch(() => [] as ProjectFolder[]),
      ]).then(([list, folderList]) => {
        if (!alive) return;
        loading = false;
        attempt = 0;
        readAt = Date.now();
        setProjects(list.map((p) => ({ ...p, poster: posterOf(p) })));
        setFolders(folderList);
        setLoaded(true);
        setLoadFailed(false);
      }, () => {
        if (!alive) return;
        loading = false;
        const wait = loadRetryDelay(attempt++);
        if (wait === null) { setLoadFailed(true); return; }
        retry = setTimeout(refresh, wait);
      });
    };
    const visible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - readAt < FOCUS_REFRESH_MS) return;
      refresh();
    };
    refresh();
    window.addEventListener('focus', visible);
    document.addEventListener('visibilitychange', visible);
    return () => {
      alive = false;
      if (retry) clearTimeout(retry);
      stop?.abort();
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [open, tries]);
  const retryLoad = React.useCallback(() => setTries((n) => n + 1), []);

  const reloadFolders = React.useCallback(() => {
    void folderApi.list().then(setFolders, () => {});
    /* a card keeps the picture it shows, unless its cover changed meanwhile (from the editor, or another window) */
    void api.projects().then((list) => setProjects((cur) => list.map((p) => {
      const shown = cur.find((c) => c.id === p.id);
      return { ...p, poster: shown && shown.cover === p.cover ? shown.poster ?? posterOf(p) : posterOf(p) };
    })), () => {});
  }, []);

  /** A project's cover set or taken off (null): its card asks for its picture again. */
  const coverChanged = React.useCallback((id: string, cover: number | null) => {
    setProjects((list) => list.map((p) => {
      if (p.id !== id) return p;
      const next = { ...p, cover: cover ?? undefined };
      return { ...next, poster: posterOf(next) };
    }));
  }, []);
  /* the library moved (Settings): its projects, where they are now */
  React.useEffect(() => {
    if (!open) return undefined;
    window.addEventListener(LIBRARY_EVENT, reloadFolders);
    return () => window.removeEventListener(LIBRARY_EVENT, reloadFolders);
  }, [open, reloadFolders]);

  /**
   * How many of `ids` an agent is working in right now, read afresh (an agent may have started or finished since the
   * list was read); each card's mark follows.
   */
  async function workingIn(ids: string[]): Promise<number> {
    const list = await api.projects().catch(() => null);
    if (!list) return 0;
    const now = new Map(list.map((p) => [p.id, Boolean(p.working)]));
    setProjects((cur) => cur.map((p) => (now.has(p.id) && Boolean(p.working) !== now.get(p.id) ? { ...p, working: now.get(p.id) } : p)));
    return ids.filter((id) => now.get(id)).length;
  }

  /** What to say when an agent is working in `n` of the projects asked to be deleted (`of` of them). */
  const agentRunning = (n: number, of: number) => (n === 1 && of === 1 ? t('projects.agentRunningDelete') : t('projects.agentRunningDeleteMany').replace('{n}', String(n)));

  /** Delete projects (their folders go to the Trash), optimistically; the ones that fail come back. Returns the ids deleted. */
  async function deleteProjects(ids: string[]): Promise<Set<string>> {
    const before = projects;
    const drop = new Set(ids);
    setProjects((list) => list.filter((p) => !drop.has(p.id)));
    /* null: deleted; else why not ('agent-running': an agent started in it since the list was read) */
    /* `lost`: no answer came (the request was cut off, as when the page showing one of them leaves it) */
    /* `kept` (Windows): the Recycle Bin would not take its folder, so it stays where it is, and the person hears why */
    const results = await Promise.all(ids.map((id) => api.forget(id).then(() => null, (e: unknown) => ({
      id, working: e instanceof ApiError && e.body.code === 'agent-running', lost: !(e instanceof ApiError),
      kept: e instanceof ApiError ? recycleRefusalOf(e.body) : null,
    }))));
    /* the ones still on the list (lib/project-delete): one gone already, or whose lost answer was a delete, was deleted */
    const failed = await stillThere(results.filter((r): r is { id: string; working: boolean; lost: boolean; kept: RecycleRefusal | null } => r !== null),
      () => api.projects().then((list) => list.map((p) => p.id)));
    if (failed.length) {
      const back = new Set(failed.map((f) => f.id));
      setProjects((list) => [...list, ...before.filter((p) => back.has(p.id)).map((p) => (failed.find((f) => f.id === p.id)?.working ? { ...p, working: true } : p))]);
      const working = failed.filter((f) => f.working).length;
      const kept = failed.find((f) => f.kept)?.kept;
      flash(working ? agentRunning(working, ids.length) : kept ? recycleRefusalWords(t, kept) : t('project.deleteFailed'));
    }
    const gone = new Set(failed.map((f) => f.id));
    return new Set(ids.filter((id) => !gone.has(id)));
  }

  async function createFolder(name: string, parentId: string | null = null): Promise<ProjectFolder | null> {
    try {
      const folder = await folderApi.create(name, parentId);
      setFolders((list) => [...list, folder]);
      return folder;
    } catch {
      return null;
    }
  }

  /** A folder into another (null: the top level), with what it holds. */
  function moveFolder(id: string, parentId: string | null) {
    setFolders((list) => list.map((f) => (f.id === id ? { ...f, parentId: parentId ?? undefined } : f)));
    folderApi.moveFolder(id, parentId).then(
      (folder) => setFolders((list) => list.map((f) => (f.id === id ? folder : f))),
      () => reloadFolders(),
    );
  }

  function renameFolder(id: string, name: string) {
    setFolders((list) => list.map((f) => (f.id === id ? { ...f, name } : f)));
    folderApi.rename(id, name).then(
      (folder) => setFolders((list) => list.map((f) => (f.id === id ? folder : f))),
      () => reloadFolders(),
    );
  }

  function moveProject(projectId: string, folderId: string | null) {
    setProjects((list) => list.map((p) => (p.id === projectId ? { ...p, folderId: folderId ?? undefined } : p)));
    folderApi.move(projectId, folderId).catch(() => reloadFolders());
  }

  /**
   * Delete a folder and the projects in it: the folder leaves the list, then each project is
   * deleted as one is (its folder to the Trash). A project that fails stays, at the top level. Returns the ids deleted.
   */
  async function deleteFolder(folder: ProjectFolder): Promise<Set<string>> {
    /* the folders inside it go with it */
    const gone = new Set([folder.id, ...folders.filter((f) => folderTrail(folders, f.id).some((up) => up.id === folder.id)).map((f) => f.id)]);
    setFolders((list) => list.filter((f) => !gone.has(f.id)));
    let inside: string[];
    try {
      inside = await folderApi.remove(folder.id);
    } catch {
      flash(t('project.deleteFailed'));
      reloadFolders();
      return new Set();
    }
    setProjects((list) => list.map((p) => (p.folderId && gone.has(p.folderId) ? { ...p, folderId: undefined } : p)));
    return deleteProjects(inside);
  }

  async function renameProject(id: string, name: string) {
    const before = projects;
    setProjects((list) => list.map((p) => (p.id === id ? { ...p, name } : p)));
    try {
      const renamed = await api.rename(id, name);
      /* the server cleans the name for the file system: show what the folder is really called */
      setProjects((list) => list.map((p) => (p.id === id ? { ...p, ...renamed } : p)));
      /* its tab says the new name, also while that tab has no page to say it */
      const tab = (await studioHost?.tabs?.list().catch(() => null))?.tabs.find((x) => x.projectId === id);
      if (tab) void studioHost?.tabs?.retitle?.(tab.id, renamed.name);
    } catch (e) {
      setProjects(before);
      /* a name that is taken: retrying can't help, so the message says what to do instead */
      flash(e instanceof ApiError && e.body.code === 'agent-running' ? t('projects.agentRunningRename')
        : e instanceof ApiError && e.body.code === 'export-running' ? t('projects.exportRunningRename')
        : e instanceof ApiError && e.body.code === 'folder-busy' ? t('projects.folderBusyRename')
        : e instanceof ApiError && e.status === 409 ? t('projects.renameTaken').replace('{name}', name.trim()) : t('project.renameFailed'));
    }
  }

  return { projects, folders, loaded, loadFailed, retryLoad, error, flash, reload: reloadFolders, agentRunning, workingIn, deleteProjects, renameProject, createFolder, renameFolder, moveFolder, moveProject, deleteFolder, coverChanged };
}

/** The launcher's views: the person's projects only. The examples are no longer offered. */
export type LauncherView = 'projects' | 'examples';

/** How long the projects window waits for the tab it opened to cover it before it closes anyway. */
const COVER_WAIT_MS = 4000;

/** How long it waits after asking once more, for a tab whose first go was lost. */
const COVER_RETRY_MS = 3000;

/** The title row's left: the projects. There is no examples tab to switch to. */
export function LauncherSwitch(_props: { view: LauncherView; onView: (view: LauncherView) => void }) {
  const t = useT();
  return <span className="mr-auto text-[17px] font-semibold tracking-[-0.01em] text-[var(--text)]">{t('launcher.projects')}</span>;
}


export function ProjectsPopover({
  open,
  currentProjectId,
  onOpen,
  onCurrentRemoved,
  onClose,
  examples,
  onUseCanvas,
}: {
  open: boolean;
  /** The project open in the editor ("" when none: Studio has no project to show, and this window is all there is). */
  currentProjectId: string;
  /**
   * Go to this project. The popover shows "Opening project" until `currentProjectId` changes, then closes; picking
   * the project already open just closes it.
   */
  onOpen: (projectId: string) => void;
  /** The project open in the editor was deleted: leave it (its API answers 404 from now on). */
  onCurrentRemoved: () => void;
  /** Missing: the window cannot be closed (there is no project behind it). */
  onClose?: () => void;
  /** open on the examples (the app's chat asked for them), and on this one's page */
  examples?: { example?: string };
  /** over a film: an example's canvas laid down on its own */
  onUseCanvas?: (example: Example) => void;
}) {
  const t = useT();
  const lib = useProjectLibrary(open);
  const { flash } = lib;
  /* a creation that failed, or one made without its first film.html: said with what to do about it
     (reason, path and hint from studio/server/projects.mjs); with a projectId it was made and only needs opening */
  const [createNotice, setCreateNotice] = React.useState<{ failure: CreateFailure; folderId: string | null; projectId?: string } | null>(null);
  const cover = useProjectCover(lib.coverChanged, React.useCallback(() => flash(t('projects.coverFailed')), [flash, t]));
  /* each time it opens: the projects. The examples are no longer offered, even when an older caller asks for them. */
  const [view, setView] = React.useState<LauncherView>('projects');
  React.useEffect(() => { if (open) setView('projects'); }, [open]);
  const showView = setView;
  const [pendingDelete, setPendingDelete] = React.useState<string[] | null>(null);
  /* a new project's name and directory (1.0): both the person's, not a folder name and the library's */
  const [newAsk, setNewAsk] = React.useState<{ folderId: string | null; name: string; folder: string; error: string | null } | null>(null);
  const [pendingFolder, setPendingFolder] = React.useState<ProjectFolder | null>(null);
  const [busy, setBusy] = React.useState<'creating' | 'opening' | 'duplicating' | null>(null);
  /* Studio's folder browser (no app to pick folders), "Get from GitHub", and a folder without a film to start one in */
  const [browser, setBrowser] = React.useState<{ mode: 'open' } | { mode: 'locate'; project: LibraryProject } | null>(null);
  const [github, setGithub] = React.useState<{ url?: string; start?: boolean; title?: string } | null>(null);
  const [askStart, setAskStart] = React.useState<string | null>(null);
  const close = React.useCallback(() => onClose?.(), [onClose]);

  React.useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      /* the creation failure is said over this dialog: Esc puts it away first */
      if (createNotice) { setCreateNotice(null); return; }
      if (!pendingDelete && !pendingFolder && !askStart) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close, pendingDelete, pendingFolder, askStart, createNotice]);

  const go = (projectId: string, kind: 'creating' | 'opening') => {
    /* the project already open: nowhere to go, and an "Opening" that would never end */
    if (projectId === currentProjectId) { close(); return; }
    /* with tabs it opens in its own tab, not this page: this window stays until that tab covers it (closed first, the
       page behind would show for a moment), then it is done here; a few seconds at most */
    const tabs = studioHost?.tabs;
    if (tabs) {
      setBusy(kind);
      let stop = () => {};
      let timer = 0;
      let asked = 0;
      const done = () => { stop(); stop = () => {}; clearTimeout(timer); setBusy(null); close(); };
      /* a tab can be lost on its first go (its page failed to load, or the event that says it is in front did too):
         asking once more activates it, and a page that failed is loaded anew; if even that does not show it, the
         click says so instead of doing nothing at all */
      const waitCovered = (ms: number) => {
        timer = window.setTimeout(() => {
          if (asked === 0) { asked = 1; onOpen(projectId); waitCovered(COVER_RETRY_MS); return; }
          stop();
          stop = () => {};
          setBusy(null);
          lib.flash(t('projects.openUnresponsive'));
        }, ms);
      };
      stop = tabs.onCovered?.(done) ?? (() => {});
      waitCovered(COVER_WAIT_MS);
      onOpen(projectId);
      return;
    }
    setBusy(kind);
    onOpen(projectId);
  };

  /** The card may have gone since the last refresh: check before opening a tab or entering the editor. */
  async function openListed(project: LibraryProject) {
    if (project.missing) { lib.flash(t(project.missingReason === 'film' ? 'projects.missingFilmOpen' : 'projects.missingOpen')); return; }
    setBusy('opening');
    try {
      const { project: current } = await within(api.opened(project.id), LIST_WAIT_MS);
      if (current.missing) {
        setBusy(null);
        lib.retryLoad();
        lib.flash(t(current.missingReason === 'film' ? 'projects.missingFilmOpen' : 'projects.missingOpen'));
        return;
      }
      go(project.id, 'opening');
    } catch (e) {
      setBusy(null);
      lib.retryLoad();
      lib.flash(e instanceof ApiError && (e.status === 404 || e.status === 410)
        ? t(e.body.code === 'missing-film' ? 'projects.missingFilmOpen' : 'projects.missingOpen')
        : t('projects.openFolderFailed').replace('{error}', e instanceof Error ? e.message : String(e)));
    }
  }
  /* closed: nothing in progress shows when it opens again */
  React.useEffect(() => { if (!open) setBusy(null); }, [open]);
  /* Esc backs out of the new-project dialog, as it does of every confirmation: left open, its layer takes every
     click, and the projects behind it look unresponsive */
  React.useEffect(() => {
    if (!newAsk || busy === 'creating') return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setNewAsk(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [newAsk, busy]);
  /* another project opened: done */
  const latestClose = React.useRef(close);
  latestClose.current = close;
  const wasOpen = React.useRef(open);
  wasOpen.current = open;
  const shownFor = React.useRef(currentProjectId);
  React.useEffect(() => {
    if (shownFor.current === currentProjectId) return;
    shownFor.current = currentProjectId;
    setBusy(null);
    if (wasOpen.current) latestClose.current();
  }, [currentProjectId]);

  /** A new project in `folderId` (null: the top level) — in the library, or in a directory the person picks, with the name they type (1.0). */
  async function createProject(folderId: string | null, name: string, folder: string) {
    const clean = name.trim();
    if (!clean) { setNewAsk((cur) => (cur ? { ...cur, error: t('projects.newNameRequired') } : cur)); return; }
    if (/[\\/:*?"<>|]/.test(clean)) { setNewAsk((cur) => (cur ? { ...cur, error: t('projects.newNameInvalid') } : cur)); return; }
    setBusy('creating');
    try {
      const project = folder.trim()
        ? await api.openFolder(`${folder.trim().replace(/[\\/]+$/, '')}/${clean}`)
        : await newProjectIn(folderId, { create: () => api.newProject(clean, readLastSubtitleStyle() ?? undefined), move: folderApi.move });
      setNewAsk(null);
      /* it was made, but its first film.html could not be written: said, not hidden, before it opens */
      if (project.warning) {
        setBusy(null);
        setCreateNotice({ failure: project.warning, folderId, projectId: project.id });
      } else go(project.id, 'creating');
    } catch (e) {
      setBusy(null);
      setNewAsk((cur) => (cur ? { ...cur, error: message(e) } : cur));
    }
  }
  function askNewProject(folderId: string | null) {
    setNewAsk({ folderId, name: t('project.untitled'), folder: '', error: null });
  }

  /** What a refusal says, in the person's language: the disk's reason when it is one the dialog knows, else the API's own words. */
  function refusalText(f: { reason: string; message: string; path?: string; code?: string }): string {
    if (!CREATE_REASONS.has(f.reason)) return f.code ? t('projects.create.error.unknown').replace('{code}', f.code) : f.message;
    return t(`projects.create.error.${f.reason}`).replace('{path}', f.path ?? '');
  }

  /** The failure, with what can be done about it. */
  function failureBody(f: CreateFailure): string {
    return `${refusalText(f)}\n${t(CREATE_REASONS.has(f.reason) ? `projects.create.hint.${f.reason}` : 'projects.create.hint.unknown')}`;
  }

  function retryCreate() {
    const pending = createNotice;
    if (!pending || pending.projectId) return;
    setCreateNotice(null);
    void createProject(pending.folderId, t('project.untitled'), '');
  }

  /** The project was made, whatever its first film.html did: open it. */
  function openCreated() {
    const made = createNotice;
    if (!made?.projectId) return;
    setCreateNotice(null);
    go(made.projectId, 'creating');
  }

  /** Copy what failed, for a report (the log has the same, in full). */
  async function copyFailure() {
    const f = createNotice?.failure;
    if (!f) return;
    const text = [failureBody(f), f.path ? `path: ${f.path}` : '', f.code ? `code: ${f.code}` : '', `message: ${f.message}`, 'log: .hhai-studio/logs/projects.log'].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      flash(t('connection.copied'));
    } catch {
      flash(t('projects.createCopyFailed'));
    }
  }

  /** A library folder the person picks instead (kept in prefs.json, as in Settings), then the project again. */
  async function changeLibraryFolder() {
    const pending = createNotice;
    if (!pending || pending.projectId) return;
    try {
      const at = pending.failure.path;
      const folder = studioHost?.folders
        ? await studioHost.folders.pick({ title: t('projects.createChooseFolder'), ...(at ? { at } : {}) })
        : await api.pickFolder(t('projects.createChooseFolder'), at);
      if (!folder) return;
      await api.setPrefs({ projectsFolder: folder });
      window.dispatchEvent(new Event(LIBRARY_EVENT));
      setCreateNotice(null);
      void createProject(pending.folderId, t('project.untitled'), '');
    } catch (e) {
      flash(t('projects.createFolderFailed').replace('{error}', messageOf(e)));
    }
  }

  async function duplicateProject(project: LibraryProject) {
    if (busy) return;
    setBusy('duplicating');
    try {
      const name = t('projects.duplicateName').replace('{name}', () => project.name);
      const copy = await api.duplicateProject(project.id, name);
      go(copy.id, 'opening');
    } catch (e) {
      setBusy(null);
      if (e instanceof ApiError && (e.status === 404 || e.status === 410)) lib.retryLoad();
      lib.flash(t('projects.duplicateFailed').replace('{error}', () => message(e)));
    }
  }

  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

  /**
   * Open a folder as a project: the one dropped, else the one the app asks the person for, else (no app) Studio's
   * folder browser.
   */
  async function openFolder(path?: string) {
    if (!path && !studioHost?.folders) { setBrowser({ mode: 'open' }); return; }
    const folder = path ?? await studioHost?.folders?.pick();
    if (!folder) return;
    try {
      await openPicked(folder, false);
    } catch (e) {
      lib.flash(t('projects.openFolderFailed').replace('{error}', message(e)));
    }
  }

  /**
   * A folder picked: opened when it holds a film; one without is asked about first (`start`: the person already chose
   * to start a film there). Throws what to say.
   */
  async function openPicked(folder: string, start: boolean) {
    let project: { id: string };
    setBusy('opening');
    try {
      project = start ? await api.openFolder(folder) : await sourcesApi.openExisting(folder);
    } catch (e) {
      setBusy(null);
      if (e instanceof SourceError && e.code === 'no-film') { setAskStart(folder); return; }
      if (e instanceof SourceError && e.code === 'not-found') throw new Error(t('projects.browse.error.notFound'));
      throw e;
    }
    setBrowser(null);
    go(project.id, 'opening');
  }

  /** A project whose folder is gone, pointed at the folder it is in now: the app's dialog, else Studio's browser. */
  async function locate(project: LibraryProject) {
    if (!studioHost?.folders) { setBrowser({ mode: 'locate', project }); return; }
    const folder = await studioHost.folders.pick();
    if (!folder) return;
    try {
      await locateTo(project, folder);
    } catch (e) {
      lib.flash(t('projects.locateFailed').replace('{error}', message(e)));
    }
  }

  async function locateTo(project: LibraryProject, folder: string) {
    try {
      await sourcesApi.locate(project.id, folder);
    } catch (e) {
      if (e instanceof SourceError && e.code === 'no-film') throw new Error(t('projects.locateNoFilm'));
      throw e;
    }
    setBrowser(null);
    lib.reload();
  }

  /* a folder dropped on the list is opened (where the app can tell where it is) */
  const folderOf = (e: React.DragEvent) => [...e.dataTransfer.items].find((item) => item.webkitGetAsEntry()?.isDirectory)?.getAsFile() ?? null;
  const onDragOver = (e: React.DragEvent) => {
    if (studioHost?.folders && e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
  };
  const onDrop = (e: React.DragEvent) => {
    if (!studioHost?.folders) return;
    e.preventDefault();
    const file = folderOf(e);
    const path = file ? studioHost.folders.pathOf(file) : '';
    if (path) void openFolder(path);
    else lib.flash(t('projects.dropFolder'));
  };

  if (!open) return null;

  /* unavailable projects only leave the list; any remaining files stay on disk */
  const pendingMissing = (pendingDelete ?? []).filter((id) => lib.projects.find((p) => p.id === id)?.missing).length;
  const onlyMissing = pendingDelete != null && pendingMissing === pendingDelete.length;
  const deleteTitle = !pendingDelete ? ''
    : onlyMissing ? t('projects.removeTitle')
      : pendingDelete.length > 1 ? t('confirm.deleteManyTitle').replace('{n}', String(pendingDelete.length)) : t('confirm.deleteTitle');
  const deleteDesc = !pendingDelete ? ''
    : onlyMissing ? t('projects.removeDesc')
      : `${t(pendingDelete.length > 1 ? 'confirm.deleteManyDesc' : 'confirm.deleteDesc')}${pendingMissing ? ` ${t('projects.removeAlso')}` : ''}`;
  /* what deleting it takes: its projects and those of the folders inside it */
  const folderHeld = pendingFolder ? (folderCounts(lib.projects, lib.folders)[pendingFolder.id] ?? 0) : 0;

  const content = (
    <>
      <div className="fixed inset-0 z-[10040] bg-black/60" onMouseDown={close} />
      <div
        role="dialog"
        aria-label={t('project.projects')}
        aria-modal="true"
        className={`fixed left-1/2 top-1/2 z-[10050] flex ${LARGE_DIALOG_SIZE} -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-topbar-popover)] shadow-[0_24px_64px_rgba(0,0,0,0.35)]`}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {cover.picker}
          {view === 'examples' ? (
            <ExamplesGallery
              key={examples?.example ?? ''}
              heading={<LauncherSwitch view={view} onView={showView} />}
              {...(examples?.example ? { initial: examples.example } : {})}
              onClose={onClose}
              onStart={(example) => {
                /* one that comes with Studio: its folder is copied into the library and opened; one from a repository
                   downloads (the GitHub dialog, with its progress) */
                if (!example.local) { setGithub({ url: example.url, start: true, title: example.title }); return; }
                setBusy('creating');
                void sourcesApi.startExample(example.id).then((project) => {
                  setBusy(null);
                  lib.retryLoad();
                  go(project.id, 'opening');
                }).catch((e) => {
                  setBusy(null);
                  lib.flash(t('projects.openFolderFailed').replace('{error}', e instanceof Error ? e.message : String(e)));
                });
              }}
              /* over a film: the example pointed at in its chat, for the agent to follow (as the Community does) */
              {...(currentProjectId && studioHost?.refer ? { onReference: (example: Example, part: ExamplePart) => {
                void sourcesApi.exampleFolder(example.id).catch(() => {});
                studioHost?.refer?.({
                  kind: 'example', id: example.id, title: example.title, url: example.url, ...(example.description ? { description: example.description } : {}),
                  ...(part ? { start: part.from, end: part.to, ...(part.segment ? { segment: part.segment } : {}) } : {}),
                });
                onClose?.();
              } } : {})}
              {...(currentProjectId && onUseCanvas ? { onUseCanvas } : {})}
              /* over a film: how it was made, asked in its chat */
              {...(currentProjectId && studioHost?.ask ? { onExplain: (example: Example, canvas: boolean) => {
                void sourcesApi.exampleFolder(example.id).catch(() => {});
                studioHost?.ask?.({
                  text: t(canvas ? 'gallery.explainAskCanvas' : 'gallery.explainAsk'),
                  refs: [{ kind: 'example', id: example.id, title: example.title, url: example.url, ...(example.description ? { description: example.description } : {}), ...(canvas ? { canvas: true } : {}) }],
                });
                onClose?.();
              } } : {})}
            />
          ) : lib.loaded ? (
            <ProjectCoverContext.Provider value={cover.actions}>
            <ProjectsView
              heading={<LauncherSwitch view={view} onView={showView} />}
              projects={lib.projects}
              creating={busy !== null}
              onNewProject={(folderId) => askNewProject(folderId)}
              onOpenFolder={() => void openFolder()}
              onGetFromGitHub={() => setGithub({})}
              onLocate={(project) => void locate(project)}
              /* presence is checked again before opening the editor */
              onOpen={(project) => { void openListed(project); }}
              onRename={(projectId, name) => void lib.renameProject(projectId, name)}
              onDuplicate={(project) => void duplicateProject(project)}
              /* an agent working in one: said at once, before asking (the server refuses it too) */
              onDelete={(ids) => void lib.workingIn(ids).then((working) => {
                if (working) lib.flash(lib.agentRunning(working, ids.length));
                else setPendingDelete(ids);
              })}
              folders={lib.folders}
              onCreateFolder={lib.createFolder}
              onRenameFolder={lib.renameFolder}
              onDeleteFolder={(folder) => {
                const inside = lib.projects.filter((p) => p.folderId === folder.id).map((p) => p.id);
                void lib.workingIn(inside).then((working) => {
                  if (working) lib.flash(lib.agentRunning(working, inside.length));
                  else setPendingFolder(folder);
                });
              }}
              onMoveToFolder={lib.moveProject}
              onMoveFolder={lib.moveFolder}
              onClose={onClose}
            />
            </ProjectCoverContext.Provider>
          ) : lib.loadFailed ? (
            <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 text-[13px] text-[var(--text-muted)]">
              {t('projects.loadFailed')}
              <button
                type="button"
                onClick={lib.retryLoad}
                className="h-8 rounded-lg bg-[var(--bg-field)] px-3 text-[12.5px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)]"
              >
                {t('projects.loadRetry')}
              </button>
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center text-[var(--text-muted)]">
              <Loader2 size={18} className="animate-spin" />
            </div>
          )}
        </div>
        {busy ? (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[var(--bg-panel)]/70">
            <div className="flex items-center gap-2 rounded-lg bg-[var(--bg-raised)] px-4 py-3 text-sm shadow-lg">
              <Loader2 size={16} className="animate-spin" />{t(busy === 'creating' ? 'projects.creating' : busy === 'duplicating' ? 'projects.duplicating' : 'projects.opening')}
            </div>
          </div>
        ) : null}
        {lib.error ? (
          <div role="alert" className="pointer-events-none absolute bottom-4 left-1/2 z-30 -translate-x-1/2 rounded-full border border-[var(--err)]/40 bg-[var(--bg-raised)] px-4 py-2 text-[12.5px] font-medium text-[var(--err)] shadow-[var(--shadow-lg)]">
            {lib.error}
          </div>
        ) : null}
      </div>
      {/* a new project: the person's name and directory (1.0) */}
      {newAsk ? (
        /* Esc or a click outside it backs out, as every other dialog here: left open, its layer takes every click,
           and the projects behind it look unresponsive */
        <div className="fixed inset-0 z-[10100] grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={t('projects.newTitle')}
          onClick={() => { if (busy !== 'creating') setNewAsk(null); }}>
          <div className="w-full max-w-[430px] rounded-xl border bg-[var(--bg-panel)] p-4 shadow-2xl" style={{ borderColor: 'var(--border)' }} onClick={(event) => event.stopPropagation()}>
            <h2 className="text-[14px] font-semibold">{t('projects.newTitle')}</h2>
            <label className="mt-3 block text-[11.5px] text-[var(--text-muted)]">{t('projects.newName')}
              <input autoFocus data-new-project-name value={newAsk.name}
                onChange={(e) => setNewAsk({ ...newAsk, name: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Enter') void createProject(newAsk.folderId, newAsk.name, newAsk.folder); }}
                className="mt-1 h-8 w-full rounded-md border bg-[var(--bg-field)] px-2 text-[12.5px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                style={{ borderColor: 'var(--border)' }} />
            </label>
            <label className="mt-2 block text-[11.5px] text-[var(--text-muted)]">{t('projects.newDirectory')}
              <div className="mt-1 flex gap-1.5">
                <input data-new-project-folder value={newAsk.folder} placeholder={t('projects.newFolderHint')}
                  onChange={(e) => setNewAsk({ ...newAsk, folder: e.target.value })}
                  className="h-8 min-w-0 flex-1 rounded-md border bg-[var(--bg-field)] px-2 text-[12.5px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  style={{ borderColor: 'var(--border)' }} />
                <button type="button"
                  onClick={() => { void Promise.resolve(api.pickFolder(t('projects.newFolderPick'), newAsk.folder || undefined)).then((folder) => { if (folder) setNewAsk((cur) => (cur ? { ...cur, folder } : cur)); }, () => {}); }}
                  className="h-8 shrink-0 rounded-md border px-2 text-[11.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                  style={{ borderColor: 'var(--border)' }}>{t('projects.newBrowse')}</button>
              </div>
            </label>
            {newAsk.error ? <p role="alert" className="mt-2 text-[11.5px] text-[var(--err)]">{newAsk.error}</p> : null}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setNewAsk(null)}
                className="h-8 rounded-md px-3 text-[12px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">{t('confirm.cancel')}</button>
              <button type="button" disabled={busy === 'creating'}
                onClick={() => void createProject(newAsk.folderId, newAsk.name, newAsk.folder)}
                className="h-8 rounded-md bg-[var(--accent)] px-3 text-[12px] font-medium text-white transition disabled:opacity-60">{t('projects.newCreate')}</button>
            </div>
          </div>
        </div>
      ) : null}
      <ConfirmDialog
        open={!!pendingDelete}
        title={deleteTitle}
        description={deleteDesc}
        confirmLabel={onlyMissing ? t('projects.removeFromList') : t('confirm.delete')}
        cancelLabel={t('confirm.cancel')}
        danger={!onlyMissing}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const ids = pendingDelete;
          setPendingDelete(null);
          if (!ids) return;
          void lib.deleteProjects(ids).then((deleted) => {
            /* their tabs close together, this page's own among them */
            if (deleted.size) void studioHost?.tabs?.gone?.([...deleted]);
            if (deleted.has(currentProjectId)) onCurrentRemoved();
          });
        }}
      />
      {browser ? (
        <FolderBrowserDialog
          mode={browser.mode}
          title={browser.mode === 'locate' ? t('projects.locateTitle').replace('{name}', browser.project.name) : t('projects.browse.title')}
          subtitle={browser.mode === 'locate' ? browser.project.path : undefined}
          onPick={(path, start) => (browser.mode === 'locate' ? locateTo(browser.project, path) : openPicked(path, start))}
          onClose={() => setBrowser(null)}
        />
      ) : null}
      {github ? (
        <GitHubDialog
          url={github.url}
          start={github.start}
          title={github.title}
          onDone={(projectId) => { setGithub(null); go(projectId, 'opening'); }}
          onClose={() => setGithub(null)}
        />
      ) : null}
      <ConfirmDialog
        open={!!askStart}
        title={t('projects.startFilmTitle')}
        description={t('projects.startFilmDesc').replace('{name}', (askStart ?? '').split(/[\\/]/).filter(Boolean).pop() ?? '')}
        confirmLabel={t('projects.startFilm')}
        cancelLabel={t('confirm.cancel')}
        onCancel={() => setAskStart(null)}
        onConfirm={() => {
          const folder = askStart;
          setAskStart(null);
          if (folder) void openPicked(folder, true).catch((e) => lib.flash(t('projects.openFolderFailed').replace('{error}', message(e))));
        }}
      />
      <ConfirmDialog
        open={!!pendingFolder}
        title={pendingFolder ? `${t('projects.deleteFolder')} · ${pendingFolder.name}` : ''}
        description={t(folderHeld === 0 ? 'projects.deleteFolderHintEmpty' : folderHeld === 1 ? 'projects.deleteFolderHintOne' : 'projects.deleteFolderHint').replace('{n}', String(folderHeld))}
        confirmLabel={t('confirm.delete')}
        cancelLabel={t('confirm.cancel')}
        danger
        onCancel={() => setPendingFolder(null)}
        onConfirm={() => {
          const folder = pendingFolder;
          setPendingFolder(null);
          if (!folder) return;
          void lib.deleteFolder(folder).then((deleted) => {
            if (deleted.size) void studioHost?.tabs?.gone?.([...deleted]);
            if (deleted.has(currentProjectId)) onCurrentRemoved();
          });
        }}
      />
      {createNotice ? (
        <div
          className="fixed inset-0 z-[10100] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
          style={{ animation: 'openfilm-rise 0.16s ease-out both' }}
          onClick={() => setCreateNotice(null)}
        >
          <div className="w-full max-w-[460px]" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t(createNotice.projectId ? 'projects.createWarningTitle' : 'projects.createFailedTitle')}>
            <Card
              title={t(createNotice.projectId ? 'projects.createWarningTitle' : 'projects.createFailedTitle')}
              body={createNotice.projectId ? t('projects.createWarning').replace('{reason}', refusalText(createNotice.failure)) : failureBody(createNotice.failure)}
              onClose={() => setCreateNotice(null)}
            >
              <CardActions>
                <CardButton weight="quiet" onClick={() => void copyFailure()}>{t('projects.createCopy')}</CardButton>
                {createNotice.projectId ? (
                  <CardButton weight="primary" onClick={openCreated}>{t('projects.createOpen')}</CardButton>
                ) : (
                  <>
                    <CardButton onClick={() => void changeLibraryFolder()}>{t('projects.createElsewhere')}</CardButton>
                    <CardButton weight="primary" onClick={retryCreate}>{t('projects.createRetry')}</CardButton>
                  </>
                )}
              </CardActions>
            </Card>
          </div>
        </div>
      ) : null}
    </>
  );
  return createPortal(content, document.body);
}
