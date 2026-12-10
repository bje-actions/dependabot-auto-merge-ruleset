import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    passWithNoTests: false,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'cobertura'],
      reportsDirectory: 'coverage',
      include: ['src/**/*.ts'],
      // main.ts and github.ts are the I/O adapter: the entry point that reads
      // inputs and sets outputs, and the Octokit calls. This config measures
      // all code that they call, with a fake. The smoke job in ci.yml runs
      // the bundle, but it skips at the author gate. On a Dependabot pull
      // request, it skips at the credentials after one property read. The
      // sandbox rollout tests the calls of the adapter.
      //
      // Exclude files by name with a reason. Do not lower a threshold. The
      // enterprise Code Coverage ruleset holds the repository to 95.
      exclude: ['src/main.ts', 'src/github.ts'],
      thresholds: {
        lines: 100,
        branches: 100,
        functions: 100,
        statements: 100,
      },
    },
  },
});
