import { defineConfig } from 'vitest/config';

const local = process.env.NTM_LOCAL === '1';
export default defineConfig({
  test: {
    globals: true,
    include: local ? ['tests/local/**/*.test.ts'] : ['tests/**/*.test.ts'],
    exclude: local ? ['node_modules/**'] : ['tests/local/**', 'node_modules/**'],
    testTimeout: 60_000,
  },
});
