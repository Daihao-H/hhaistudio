/**
 * The app's window: Studio's editor, as the open-source Studio is (its App, unchanged), and the chat in the column
 * Studio leaves for it (lib/host.ts `panel`). One page, one theme, one layer of dialogs over both.
 */
import { host, stageScope } from './bridge';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from 'hhai-studio/studio-ui/App.tsx';
import { FocusNav } from 'hhai-studio/studio-ui/components/FocusNav.tsx';
import { applyStudioHost } from 'hhai-studio/studio-ui/lib/host.ts';
import { installDragGuard } from 'hhai-studio/studio-ui/lib/resource-drag.ts';

import { CanvasModelPicker, canvasWritingModel } from '../chat/src/components/ModelPopover';
import { WindowEdges } from './window-edges';
import './shell.css';
import '../chat/src/chat.css';

host.canvasWriting = { Picker: CanvasModelPicker, selection: canvasWritingModel };
applyStudioHost();
installDragGuard();
createRoot(document.getElementById('root')!).render(<StrictMode><WindowEdges /><FocusNav /><App /></StrictMode>);
if (!stageScope) void import('../chat/src/mount').then(({ mountChat }) => mountChat(document.getElementById('of-chat')!));
