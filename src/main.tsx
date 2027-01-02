import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { applyTheme, getSavedThemeId } from './utils/theme';

applyTheme(getSavedThemeId());

createRoot(document.getElementById('root')!).render(<App />);
