import { describe, expect, it } from 'vitest';
import type { Outcome } from '../src/run';
import { summaryLineOf } from '../src/summary';

// One row for each Outcome. If an Outcome has no row, the type check fails.
const lines = {
  merged: null,
  'auto-merge-enabled': null,
  enqueued: null,
  'already-enabled': null,
  skipped: '⚠️ Skipped: the reason',
  'failed-open': '⚠️ Failed open: the reason',
} satisfies Record<Outcome, string | null>;

describe('summaryLineOf', () => {
  it.each(Object.entries(lines))('gives the line for %s', (outcome, line) => {
    expect(
      summaryLineOf({ outcome: outcome as Outcome, reason: 'the reason' }),
    ).toBe(line);
  });

  it('writes the detail after the line, as a new paragraph', () => {
    expect(
      summaryLineOf({
        outcome: 'skipped',
        reason: 'the reason',
        detail: 'More text.',
      }),
    ).toBe('⚠️ Skipped: the reason\n\nMore text.');
    expect(
      summaryLineOf({
        outcome: 'failed-open',
        reason: 'the reason',
        detail: 'More text.',
      }),
    ).toBe('⚠️ Failed open: the reason\n\nMore text.');
  });

  it('writes no detail for a success', () => {
    expect(
      summaryLineOf({
        outcome: 'merged',
        reason: 'the reason',
        detail: 'More text.',
      }),
    ).toBeNull();
  });
});
