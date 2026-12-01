import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Fonte do título no cabeçalho (só os caracteres latinos, servida junto com o site).
import '@fontsource/barlow-condensed/latin-400.css';
import '@fontsource/barlow-condensed/latin-700.css';
import App from './App';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
