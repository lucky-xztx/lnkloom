import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/index.css';

try {
  // A local hint only; settings.json remains authoritative after startup.
  document.documentElement.dataset.theme = localStorage.getItem('inkloom.startup.theme') || 'apple-glass';
} catch {
  document.documentElement.dataset.theme = 'apple-glass';
}

createRoot(document.getElementById('root')!).render(<App />);
