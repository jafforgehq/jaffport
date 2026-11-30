import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['test/unit/**/*.test.ts'] } },
      {
        test: {
          name: 'integration',
          include: ['test/integration/**/*.test.ts'],
          testTimeout: 30_000,
          fileParallelism: false,
        },
      },
    ],
    coverage: {
      include: ['src/**/*.ts'],
      // Electron wiring only; exercised by the end-to-end test.
      exclude: [
        'src/main/index.ts',
        'src/preload/index.ts',
        'src/renderer/index.ts',
        'src/cli/index.ts',
        'src/shared/types.ts',
      ],
      thresholds: { statements: 95, branches: 88, functions: 95, lines: 95 },
    },
  },
});
