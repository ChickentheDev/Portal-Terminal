import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { PortalShell } from './components';
import './styles.css';

// StrictMode on: TerminalPane defers its PTY spawn (and xterm dispose by one
// tick) so the dev double-mount neither double-spawns, leaks, nor hits the
// xterm 5.5 Viewport setTimeout race (Timmy G-01).
// Default shell is Brad's PortalShell. `?ui=dev1` keeps Greg's App for benches.
const params = new URLSearchParams(location.search);
const useDev1 = params.get('ui') === 'dev1';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {useDev1 ? <App /> : <PortalShell badge={null} initialSettingsOpen={params.get('settings') === '1'} />}
  </StrictMode>,
);
