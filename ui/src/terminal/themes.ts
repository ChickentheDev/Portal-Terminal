import type { ITheme } from '@xterm/xterm';

// Ported verbatim from v0.3.9 terminal.js THEMES (dev1 ships them all;
// the Settings UI to switch lands in dev2).
export const TERM_THEMES: Record<string, ITheme> = {
  dark: { background: '#000000', foreground: '#f4f4f4', cursor: '#f4f4f4', cursorAccent: '#000000', selectionBackground: '#4a4a4a' },
  light: {
    background: '#ffffff', foreground: '#0a0a0a', cursor: '#0a0a0a', cursorAccent: '#ffffff', selectionBackground: '#c4c4c4',
    white: '#8c8c8c', brightWhite: '#555555', brightBlack: '#6e6e6e', yellow: '#8a6d00', brightYellow: '#6e5600',
    green: '#1a7f37', brightGreen: '#116329', cyan: '#0f766e', brightCyan: '#0b5f58',
  },
  'warp-dark': {
    background: '#191c20', foreground: '#eaeae8', cursor: '#ffc24b', cursorAccent: '#191c20', selectionBackground: '#3a4150',
    black: '#191c20', brightBlack: '#4b525c', red: '#ff6b6b', brightRed: '#ff8787', green: '#7ed491', brightGreen: '#9be3ab',
    yellow: '#ffc24b', brightYellow: '#ffd479', blue: '#6cb6ff', brightBlue: '#8ec8ff', magenta: '#d4a0ff', brightMagenta: '#e2b8ff',
    cyan: '#4dd0e1', brightCyan: '#7fe3ee', white: '#c8cdd4', brightWhite: '#eaeae8',
  },
  dracula: {
    background: '#282a36', foreground: '#f8f8f2', cursor: '#bd93f9', cursorAccent: '#282a36', selectionBackground: '#44475a',
    black: '#21222c', brightBlack: '#6272a4', red: '#ff5555', brightRed: '#ff6e6e', green: '#50fa7b', brightGreen: '#69ff94',
    yellow: '#f1fa8c', brightYellow: '#ffffa5', blue: '#bd93f9', brightBlue: '#d6acff', magenta: '#ff79c6', brightMagenta: '#ff92df',
    cyan: '#8be9fd', brightCyan: '#a4ffff', white: '#f8f8f2', brightWhite: '#ffffff',
  },
  nord: {
    background: '#2e3440', foreground: '#eceff4', cursor: '#88c0d0', cursorAccent: '#2e3440', selectionBackground: '#434c5e',
    black: '#3b4252', brightBlack: '#4c566a', red: '#bf616a', brightRed: '#bf616a', green: '#a3be8c', brightGreen: '#a3be8c',
    yellow: '#ebcb8b', brightYellow: '#ebcb8b', blue: '#81a1c1', brightBlue: '#81a1c1', magenta: '#b48ead', brightMagenta: '#b48ead',
    cyan: '#88c0d0', brightCyan: '#8fbcbb', white: '#e5e9f0', brightWhite: '#eceff4',
  },
  'solarized-dark': {
    background: '#002b36', foreground: '#839496', cursor: '#2aa198', cursorAccent: '#002b36', selectionBackground: '#073642',
    black: '#073642', brightBlack: '#002b36', red: '#dc322f', brightRed: '#cb4b16', green: '#859900', brightGreen: '#586e75',
    yellow: '#b58900', brightYellow: '#657b83', blue: '#268bd2', brightBlue: '#839496', magenta: '#d33682', brightMagenta: '#6c71c4',
    cyan: '#2aa198', brightCyan: '#93a1a1', white: '#eee8d5', brightWhite: '#fdf6e3',
  },
  'one-dark': {
    background: '#282c34', foreground: '#abb2bf', cursor: '#61afef', cursorAccent: '#282c34', selectionBackground: '#3a404d',
    black: '#282c34', brightBlack: '#5c6370', red: '#e06c75', brightRed: '#e06c75', green: '#98c379', brightGreen: '#98c379',
    yellow: '#e5c07b', brightYellow: '#e5c07b', blue: '#61afef', brightBlue: '#61afef', magenta: '#c678dd', brightMagenta: '#c678dd',
    cyan: '#56b6c2', brightCyan: '#56b6c2', white: '#abb2bf', brightWhite: '#ffffff',
  },
};

export const MONO = 'ui-monospace, "JetBrains Mono", "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace';
export const MONO_STACKS: Record<string, string> = {
  system: MONO,
  jetbrains: '"JetBrains Mono", ' + MONO,
  fira: '"Fira Code", "Fira Mono", ' + MONO,
  plex: '"IBM Plex Mono", ' + MONO,
};
