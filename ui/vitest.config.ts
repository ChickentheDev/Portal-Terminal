import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { environment: 'node', include: ['src/glass/__tests__/**/*.test.ts'] },
});
