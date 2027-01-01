import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installTranslationResilience } from 'translation-resilience';
import { App } from './app';
import './styles.css';

// The page translation of a browser replaces the text nodes that React keeps references to. Without this, a translated page
// breaks or goes on showing old values (usability test, UP-02). It gives React its text nodes back before they are changed.
installTranslationResilience();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
