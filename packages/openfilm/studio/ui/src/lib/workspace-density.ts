/** Simple density folds the supporting panes out of the free-dock geometry so their room goes back to the work area.
 *  This is a render-time override only: the layout's own flags are never written here, so switching back to Advanced
 *  restores exactly the panes the person had open. Chat and the work area (stage / viewer / canvas) are deliberately
 *  kept: dropping chat would reset its native window bounds, and the work area is why the page exists. */
import type { WorkspaceLayout } from './workspaces.ts';
import type { WorkspaceDensity } from './workspace-pages.ts';

/** The saved flags Simple folds away. Every other field (chat, stage, mode, sides, sizes) is kept verbatim. */
export const SIMPLE_FOLDED_FLAGS = ['assets', 'layers', 'timeline', 'inspector', 'mixer', 'scopes', 'exportQueue'] as const;

export function foldedPanelsFor(density: WorkspaceDensity, layout: WorkspaceLayout): WorkspaceLayout {
  if (density !== 'simple') return layout;
  const folded: WorkspaceLayout = { ...layout };
  for (const flag of SIMPLE_FOLDED_FLAGS) folded[flag] = false;
  return folded;
}
