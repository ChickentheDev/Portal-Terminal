import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

// No StrictMode: its dev double-mount would spawn and kill a PTY per tab.
createRoot(document.getElementById('root')!).render(<App />);
