import { describe, expect, it } from 'vitest';
import {
  hasMergeQueue,
  hasRepoStatusChecks,
  isWithin,
  type MergeState,
  mergePlanOf,
  methodOf,
  propertyValueOf,
  retractionsOf,
  thresholdOf,
} from '../src/policy';

describe('propertyValueOf', () => {
  const entries = [
    { property_name: 'team', value: 'web' },
    { property_name: 'dependabot-auto-merge-semver', value: ['patch'] },
  ];

  it('passes the value on as is, an array included', () => {
    expect(propertyValueOf(entries, 'dependabot-auto-merge-semver')).toEqual([
      'patch',
    ]);
  });

  it('is null when the repository has no value', () => {
    expect(propertyValueOf(entries, 'missing')).toBeNull();
  });
});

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
    queued: null,
    autoMerge: null,
    settings: { squash: true, merge: false, rebase: false },
    ...overrides,
  });

  it('does nothing when auto-merge or the queue already has the pull request', () => {
    expect(mergePlanOf(state({ autoMerge: { app: null } }), false)).toEqual({
      kind: 'already-enabled',
    });
    expect(mergePlanOf(state({ queued: { app: null } }), true)).toEqual({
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

  describe('retractionsOf', () => {
    it('turns off auto-merge this App enabled', () => {
      expect(
        retractionsOf(state({ autoMerge: { app: 'bje-merge' } }), 'bje-merge'),
      ).toEqual(['disable-auto-merge']);
    });

    it('takes out a queue entry this App made', () => {
      expect(
        retractionsOf(state({ queued: { app: 'bje-merge' } }), 'bje-merge'),
      ).toEqual(['dequeue']);
    });

    it('turns off auto-merge before it dequeues, so it cannot queue again', () => {
      expect(
        retractionsOf(
          state({
            autoMerge: { app: 'bje-merge' },
            queued: { app: 'bje-merge' },
          }),
          'bje-merge',
        ),
      ).toEqual(['disable-auto-merge', 'dequeue']);
    });

    it.each([
      ['a person', { app: null }],
      ['another App', { app: 'renovate' }],
    ])('leaves what %s set up', (_name, setBy) => {
      expect(
        retractionsOf(state({ autoMerge: setBy, queued: setBy }), 'bje-merge'),
      ).toEqual([]);
    });

    it('does nothing when nothing is set up', () => {
      expect(retractionsOf(state(), 'bje-merge')).toEqual([]);
    });

    it('an empty slug matches nothing', () => {
      expect(
        retractionsOf(
          state({ autoMerge: { app: '' }, queued: { app: '' } }),
          '',
        ),
      ).toEqual([]);
    });
  });

  it('reports a repository with no merge method allowed', () => {
    expect(
      mergePlanOf(
        state({ settings: { squash: false, merge: false, rebase: false } }),
        false,
      ),
    ).toEqual({ kind: 'no-method' });
  });
});
