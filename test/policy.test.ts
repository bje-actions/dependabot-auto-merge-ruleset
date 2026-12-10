import { describe, expect, it } from 'vitest';
import {
  hasMergeQueue,
  hasRepoStatusChecks,
  isWithin,
  type MergeState,
  mergePlanOf,
  methodOf,
  thresholdOf,
} from '../src/policy';

describe('thresholdOf', () => {
  it('treats an unset property as major', () => {
    expect(thresholdOf(null)).toBe('major');
    expect(thresholdOf(undefined)).toBe('major');
    expect(thresholdOf('')).toBe('major');
  });

  it.each(['disabled', 'patch', 'minor', 'major'])('accepts %s', (value) => {
    expect(thresholdOf(value)).toBe(value);
  });

  it('reports an unknown value', () => {
    expect(thresholdOf('everything')).toEqual({ unknown: 'everything' });
  });

  it('reports a value that is not a string, rather than read it as unset', () => {
    expect(thresholdOf(['patch'])).toEqual({ unknown: '["patch"]' });
  });
});

describe('isWithin', () => {
  it.each([
    ['patch', 'patch', true],
    ['minor', 'patch', false],
    ['minor', 'minor', true],
    ['major', 'minor', false],
    ['patch', 'major', true],
    ['major', 'major', true],
  ] as const)('%s within %s is %s', (update, threshold, expected) => {
    expect(isWithin(update, threshold)).toBe(expected);
  });
});

describe('branch rules', () => {
  it('counts required status checks only from a repository ruleset', () => {
    expect(
      hasRepoStatusChecks([
        { type: 'required_status_checks', sourceType: 'Repository' },
      ]),
    ).toBe(true);
    expect(
      hasRepoStatusChecks([
        { type: 'required_status_checks', sourceType: 'Organization' },
        { type: 'required_status_checks', sourceType: 'Enterprise' },
        { type: 'pull_request', sourceType: 'Repository' },
      ]),
    ).toBe(false);
  });

  it('finds a merge queue from any level', () => {
    expect(
      hasMergeQueue([{ type: 'merge_queue', sourceType: 'Organization' }]),
    ).toBe(true);
    expect(
      hasMergeQueue([{ type: 'deletion', sourceType: 'Repository' }]),
    ).toBe(false);
  });
});

describe('methodOf', () => {
  it('prefers squash, then merge, then rebase', () => {
    expect(methodOf({ squash: true, merge: true, rebase: true })).toBe(
      'SQUASH',
    );
    expect(methodOf({ squash: false, merge: true, rebase: true })).toBe(
      'MERGE',
    );
    expect(methodOf({ squash: false, merge: false, rebase: true })).toBe(
      'REBASE',
    );
    expect(methodOf({ squash: false, merge: false, rebase: false })).toBeNull();
  });
});

describe('mergePlanOf', () => {
  const state = (overrides: Partial<MergeState> = {}): MergeState => ({
    mergeStateStatus: 'BLOCKED',
    isInMergeQueue: false,
    autoMergeEnabled: false,
    settings: { squash: true, merge: false, rebase: false },
    ...overrides,
  });

  it('does nothing when auto-merge or the queue already has the pull request', () => {
    expect(mergePlanOf(state({ autoMergeEnabled: true }), false)).toEqual({
      kind: 'already-enabled',
    });
    expect(mergePlanOf(state({ isInMergeQueue: true }), true)).toEqual({
      kind: 'already-enabled',
    });
  });

  it('enqueues with a merge queue, whatever the merge state', () => {
    expect(mergePlanOf(state({ mergeStateStatus: 'CLEAN' }), true)).toEqual({
      kind: 'enqueue',
    });
  });

  it.each(['CLEAN', 'HAS_HOOKS', 'UNSTABLE'])(
    'merges directly when %s',
    (status) => {
      expect(mergePlanOf(state({ mergeStateStatus: status }), false)).toEqual({
        kind: 'merge',
        method: 'SQUASH',
      });
    },
  );

  it.each(['BLOCKED', 'BEHIND', 'UNKNOWN'])(
    'enables auto-merge when %s',
    (status) => {
      expect(mergePlanOf(state({ mergeStateStatus: status }), false)).toEqual({
        kind: 'auto',
        method: 'SQUASH',
      });
    },
  );

  it('reports a repository with no merge method allowed', () => {
    expect(
      mergePlanOf(
        state({ settings: { squash: false, merge: false, rebase: false } }),
        false,
      ),
    ).toEqual({ kind: 'no-method' });
  });
});
