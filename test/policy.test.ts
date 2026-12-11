import { describe, expect, it } from 'vitest';
import {
  type BranchRule,
  branchRuleOf,
  codeOwnerBlockOf,
  codeOwnerRulesetsOf,
  hasMergeQueue,
  hasRepoStatusChecks,
  isWithin,
  type MergeState,
  mergePlanOf,
  methodOf,
  propertyValueOf,
  retractionsOf,
  rulesetAccessOf,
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

describe('branchRuleOf', () => {
  // The shapes come from a live read of `rules/branches/main` on this
  // repository.
  const pullRequest = (parameters: unknown) => ({
    type: 'pull_request',
    parameters,
    ruleset_source_type: 'Enterprise',
    ruleset_source: 'bje',
    ruleset_id: 21295778,
  });

  it('maps the source type and the ruleset ID', () => {
    expect(
      branchRuleOf({
        type: 'required_status_checks',
        parameters: { strict_required_status_checks_policy: true },
        ruleset_source_type: 'Repository',
        ruleset_id: 29159692,
      }),
    ).toEqual({
      type: 'required_status_checks',
      sourceType: 'Repository',
      rulesetId: 29159692,
    });
  });

  it('gives no ruleset ID and an empty source type when the API leaves them out', () => {
    expect(branchRuleOf({ type: 'deletion' })).toEqual({
      type: 'deletion',
      sourceType: '',
    });
  });

  it('gives no ruleset ID when the API gives null', () => {
    expect(branchRuleOf({ type: 'deletion', ruleset_id: null })).toStrictEqual({
      type: 'deletion',
      sourceType: '',
    });
  });

  it('finds a code owner review on a pull_request rule', () => {
    expect(
      branchRuleOf(pullRequest({ require_code_owner_review: true })),
    ).toEqual({
      type: 'pull_request',
      sourceType: 'Enterprise',
      rulesetId: 21295778,
      codeOwnerReview: true,
    });
  });

  it.each([
    ['false', { require_code_owner_review: false }],
    ['a string, not true', { require_code_owner_review: 'true' }],
    ['absent from the parameters', { required_approving_review_count: 1 }],
    ['absent, with no parameters', undefined],
    ['absent, with null parameters', null],
  ])('finds no code owner review when it is %s', (_name, parameters) => {
    expect(branchRuleOf(pullRequest(parameters))).toEqual({
      type: 'pull_request',
      sourceType: 'Enterprise',
      rulesetId: 21295778,
    });
  });

  it('finds no code owner review on a rule that is not pull_request', () => {
    expect(
      branchRuleOf({
        type: 'copilot_code_review',
        parameters: { require_code_owner_review: true },
        ruleset_source_type: 'Repository',
        ruleset_id: 1,
      }),
    ).toEqual({
      type: 'copilot_code_review',
      sourceType: 'Repository',
      rulesetId: 1,
    });
  });
});

describe('codeOwnerRulesetsOf', () => {
  const codeOwners = (rulesetId?: number) => {
    const rule: BranchRule = {
      type: 'pull_request',
      sourceType: 'Repository',
      codeOwnerReview: true,
    };
    if (rulesetId !== undefined) rule.rulesetId = rulesetId;
    return rule;
  };
  const checks = (rulesetId: number): BranchRule => ({
    type: 'required_status_checks',
    sourceType: 'Repository',
    rulesetId,
  });

  it('is empty when no rule requires a code owner review', () => {
    expect(
      codeOwnerRulesetsOf([
        checks(1),
        { type: 'pull_request', sourceType: 'Repository', rulesetId: 1 },
      ]),
    ).toEqual([]);
  });

  it('says if the same ruleset also requires status checks', () => {
    expect(codeOwnerRulesetsOf([checks(1), codeOwners(1)])).toEqual([
      { id: 1, statusChecks: true },
    ]);
    expect(codeOwnerRulesetsOf([checks(2), codeOwners(1)])).toEqual([
      { id: 1, statusChecks: false },
    ]);
  });

  it('does not count a rule of another type in the same ruleset', () => {
    expect(
      codeOwnerRulesetsOf([
        { type: 'merge_queue', sourceType: 'Repository', rulesetId: 1 },
        codeOwners(1),
      ]),
    ).toEqual([{ id: 1, statusChecks: false }]);
  });

  it('gives each ruleset one time, in the sequence of the rules', () => {
    expect(
      codeOwnerRulesetsOf([codeOwners(3), codeOwners(1), codeOwners(3)]),
    ).toEqual([
      { id: 3, statusChecks: false },
      { id: 1, statusChecks: false },
    ]);
  });

  it('keeps a code owner rule with no ruleset ID, with no status checks match', () => {
    expect(codeOwnerRulesetsOf([checks(1), codeOwners()])).toEqual([
      { id: null },
    ]);
  });

  it('keeps each rule with no ruleset ID in its place in the sequence', () => {
    expect(
      codeOwnerRulesetsOf([
        codeOwners(3),
        codeOwners(),
        codeOwners(1),
        codeOwners(),
      ]),
    ).toEqual([
      { id: 3, statusChecks: false },
      { id: null },
      { id: 1, statusChecks: false },
      { id: null },
    ]);
  });
});

describe('rulesetAccessOf', () => {
  it('maps the name and the bypass value', () => {
    expect(
      rulesetAccessOf({
        name: 'Protect main',
        current_user_can_bypass: 'never',
      }),
    ).toEqual({ name: 'Protect main', bypass: 'never' });
  });

  it('gives a null bypass value, which is not exempt, when the API leaves it out', () => {
    expect(rulesetAccessOf({ name: 'Protect main' })).toEqual({
      name: 'Protect main',
      bypass: null,
    });
  });
});

describe('codeOwnerBlockOf', () => {
  const access = (bypass: string | null) => ({ name: 'Code owners', bypass });

  it('passes a ruleset with no status checks when the App is exempt', () => {
    expect(
      codeOwnerBlockOf({ id: 1, statusChecks: false }, access('exempt')),
    ).toBeNull();
  });

  it('blocks a ruleset that also requires status checks, also when the App is exempt', () => {
    expect(
      codeOwnerBlockOf({ id: 1, statusChecks: true }, access('exempt')),
    ).toEqual({
      kind: 'status-checks',
      ruleset: 'Code owners',
      bypass: 'exempt',
    });
  });

  it.each(['always', 'pull_requests_only', 'never', 'some-new-value', null])(
    'blocks when the bypass value is %s',
    (bypass) => {
      expect(
        codeOwnerBlockOf({ id: 1, statusChecks: false }, access(bypass)),
      ).toEqual({ kind: 'not-exempt', ruleset: 'Code owners', bypass });
    },
  );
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
