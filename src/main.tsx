import { createRoot } from 'react-dom/client';
import App from './App';
import { isDesktop } from './bridge/tauri';
import { normalizeFrameRateLimit, normalizeThemeId } from './types/settings';
import { watchScrollbars } from './utils/motion';
import './styles/index.css';

document.documentElement.dataset.desktop = String(isDesktop);

try {
  // A local hint only; settings.json remains authoritative after startup.
  document.documentElement.dataset.theme = normalizeThemeId(localStorage.getItem('inkloom.startup.theme') || 'apple-glass');
  document.documentElement.dataset.motion = normalizeFrameRateLimit(localStorage.getItem('inkloom.startup.motion'));
} catch {
  document.documentElement.dataset.theme = 'apple-glass';
}

const stopWatchingScrollbars = watchScrollbars();
if (import.meta.hot) import.meta.hot.dispose(stopWatchingScrollbars);
createRoot(document.getElementById('root')!).render(<App />);
