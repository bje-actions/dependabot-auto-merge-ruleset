import { describe, expect, it } from 'vitest';
import type { Outcome } from '../src/run';
import { summaryLineOf } from '../src/summary';

describe('summaryLineOf', () => {
  it.each<Outcome>([
    'merged',
    'auto-merge-enabled',
    'enqueued',
    'already-enabled',
  ])('gives no line for %s', (outcome) => {
    expect(summaryLineOf({ outcome, reason: 'done' })).toBeNull();
  });

  it('marks a skip with the reason', () => {
    expect(
      summaryLineOf({ outcome: 'skipped', reason: 'the author is a person' }),
    ).toBe('⚠️ Skipped: the author is a person');
  });

  it('marks a failed-open run with the reason', () => {
    expect(
      summaryLineOf({ outcome: 'failed-open', reason: 'the API timed out' }),
    ).toBe('⚠️ Failed open: the API timed out');
  });
});
