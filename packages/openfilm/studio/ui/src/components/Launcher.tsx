/**
 * The window of an app with tabs (lib/host.ts `tabs`) when no project is open: an empty window (its top bar still
 * drags it) and the projects window over it, only with nothing behind to close it to. The project picked opens in its
 * tab. The top bar stays above the projects window's shade, in the window's color like the system's
 * window buttons beside it: its logo opens the app menu, as a project's does.
 *
 * 这里**不再挂菜单栏**（1.1.25）：进门之前的窗口上「文件 · 设置 · 帮助」和一进项目就有的那一排重复，
 * 而这几个动作在左上角的 ☰ 应用菜单与项目窗口自己里都有；顶上只留 ☰，窗口更干净。
 */
import { AppMenu } from './AppMenu';
import { ProjectsPopover } from './ProjectsLibrary';
import * as React from 'react';
/* 设置面板只在点开时用：按需加载，不占首屏 */
const SettingsModal = React.lazy(() => import('./settings/SettingsModal').then((m) => ({ default: m.SettingsModal })));
import { ProjectTabs } from './ProjectTabs';
import tabStyles from './ProjectTabs.module.css';
import { useSettings } from './settings/use-settings';

export function Launcher({ onOpen }: { onOpen: (projectId: string) => void }) {
  const [settings, setSettings] = useSettings();
  return (
    <>
      <div className="workspace-shell bg-[var(--bg-app)]" />
      {/* not inside the shell: a fixed box is a layer of its own, which would keep this bar under the shade */}
      <div data-titlebar className="fixed inset-x-0 top-0 z-[10045] flex h-8 min-w-0 items-center bg-[var(--bg-titlebar)] px-[6px]" onContextMenu={event => event.preventDefault()}>
        <div aria-hidden className={tabStyles.windowSpace} style={{ width: 'var(--titlebar-logo-x)' }} />
        <div className={tabStyles.system}><AppMenu onSettings={setSettings} /></div>
        <ProjectTabs onProjects={() => {}} />
      </div>
      <ProjectsPopover open currentProjectId="" onOpen={onOpen} onCurrentRemoved={() => {}} />
      <React.Suspense fallback={null}>
        {settings !== null && <SettingsModal open section={settings} onClose={() => setSettings(null)} />}
      </React.Suspense>
    </>
  );
}
