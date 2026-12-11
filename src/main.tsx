import { createRoot } from 'react-dom/client';
import App from './App';
import { normalizeFrameRateLimit, normalizeThemeId } from './types/settings';
import './styles/index.css';

try {
  // A local hint only; settings.json remains authoritative after startup.
  document.documentElement.dataset.theme = normalizeThemeId(localStorage.getItem('inkloom.startup.theme') || 'apple-glass');
  document.documentElement.dataset.motion = normalizeFrameRateLimit(localStorage.getItem('inkloom.startup.motion'));
} catch {
  document.documentElement.dataset.theme = 'apple-glass';
}

createRoot(document.getElementById('root')!).render(<App />);
