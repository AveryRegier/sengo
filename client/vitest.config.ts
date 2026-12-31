import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => ({
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['../scripts/test-logger-setup.ts'],
    env: { SENGO_TEST_LOGS: mode === 'debug' ? '1' : '0' },
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/sengo-test-future-phases/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.ts'],
      exclude: [
        '**/*.d.ts'
      ]
    }
  }
}));
