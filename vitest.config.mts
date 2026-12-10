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
      // inputs and sets outputs, and the Octokit calls. Everything they call
      // is measured here against a fake. The smoke job in ci.yml runs the
      // bundle, but skips at the author gate (or, on a Dependabot pull
      // request, at the credentials after one property read); the adapter's
      // calls are exercised by the sandbox rollout. Named exclusions
      // with a reason, never a lowered threshold (the enterprise Code
      // Coverage ruleset holds the repository to 95).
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
