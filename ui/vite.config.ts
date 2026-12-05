import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Tauri expects a fixed port in dev and a relative base for the bundle.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  base: './',
  server: { port: 5173, strictPort: true },
  build: {
    target: 'safari15', // WebKitGTK 2.4x ~ Safari 15+ feature set
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
  },
});
