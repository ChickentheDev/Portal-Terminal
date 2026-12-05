import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

// StrictMode on: TerminalPane defers its PTY spawn so the dev double-mount
// neither double-spawns nor leaks (Timmy's glass report G-01 / steering).
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
