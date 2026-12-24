/**
 * What the projects window can do, for a control that lives outside it: the title bar's menu bar (AppMenuBar) sits
 * above the projects window, so 文件 › 新建项目 / 打开文件夹 reach the same handlers its own buttons use
 * (components/ProjectsLibrary.tsx registers them while it is on screen, and takes them away when it goes).
 *
 * A plain object, not a store: nothing here is state, only the latest handlers.
 */
export const projectsActions: {
  /** a new project in this folder (null: the library's root), named the app's untitled name */
  newProject: ((folderId: string | null) => void) | null;
  /** pick a folder on disk and open it as a project */
  openFolder: (() => void) | null;
} = { newProject: null, openFolder: null };
