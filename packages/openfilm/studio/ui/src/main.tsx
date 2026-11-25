import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { FocusNav } from './components/FocusNav';
import './globals.css';
import { applyStudioHost } from './lib/host';
import { installDragGuard } from './lib/resource-drag';

applyStudioHost();
installDragGuard();

createRoot(document.getElementById('root')!).render(<StrictMode><FocusNav /><App /></StrictMode>);
