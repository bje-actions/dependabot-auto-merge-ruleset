import { describe, expect, it } from 'vitest';
import { run } from '../src/run';
import {
  CREDENTIALS,
  codeOwnerRule,
  event,
  fakeGitHub,
  HEAD,
  message,
  recordingLog,
  SLUG,
  STATUS_CHECKS,
  statusChecksIn,
  type World,
} from './helpers';

async function runWith(
  world: World = {},
  ev = event(),
  credentials = CREDENTIALS,
) {
  const github = fakeGitHub(world);
  const log = recordingLog();
  const result = await run(ev, credentials, github, log);
  return { result, pr: github.pr, log };
}

describe('run: the gates, each skip with a notice and no write', () => {
  it.each([
    [
      'a merge_group event',
      { name: 'merge_group', pullRequest: undefined },
      'merge_group is not a pull request event',
    ],
    [
      'a push event',
      { name: 'push', pullRequest: undefined },
      'push is not a pull request event',
    ],
    [
      'a pull request event with no pull request',
      { name: 'pull_request', pullRequest: undefined },
      'pull_request is not a pull request event',
    ],
    [
      'another event that carries a pull request',
      event({}, 'pull_request_review'),
      'pull_request_review is not a pull request event',
    ],
    [
      'a human author',
      event({ author: 'octocat' }),
      'the pull request author is octocat, not dependabot[bot]',
    ],
    [
      'a closed pull request',
      event({ state: 'closed' }),
      'the pull request is not open',
    ],
    ['a draft', event({ draft: true }), 'the pull request is a draft'],
  ])('%s', async (_name, ev, reason) => {
    const { result, pr, log } = await runWith({}, ev);
    expect(result).toEqual({ outcome: 'skipped', reason });
    expect(log.notices).toEqual([`Skipped: ${reason}.`]);
    expect(pr.approvedBy).toEqual([]);
    expect(pr.autoMerge).toBeNull();
  });

  it('runs on a pull_request event too', async () => {
    const { result } = await runWith({}, event({}, 'pull_request'));
    expect(result.outcome).toBe('auto-merge-enabled');
  });

  it('the custom property is disabled', async () => {
    const { result, pr, log } = await runWith({ property: 'disabled' });
    expect(result).toEqual({
      outcome: 'skipped',
      reason: 'dependabot-auto-merge-semver is disabled on this repository',
    });
    expect(log.warnings).toEqual([]);
    expect(pr.approvedBy).toEqual([]);
    expect(pr.autoMerge).toBeNull();
    // The App connects to take back an earlier auto-merge. Then the run
    // revokes its token.
    expect(pr.revoked).toBe(true);
  });

  it.each([
    [
      'empty credentials',
      { world: {}, credentials: { ...CREDENTIALS, privateKey: '' } },
    ],
    [
      'no installation token',
      {
        world: { connectError: new Error('Not Found') },
        credentials: CREDENTIALS,
      },
    ],
  ])(
    'the custom property is disabled, with %s, and no warning',
    async (_name, { world, credentials }) => {
      const { result, log } = await runWith(
        { property: 'disabled', ...world },
        event(),
        credentials,
      );
      expect(result).toEqual({
        outcome: 'skipped',
        reason: 'dependabot-auto-merge-semver is disabled on this repository',
      });
      expect(log.warnings).toEqual([]);
    },
  );

  it('the custom property is a list, which is unknown rather than unset', async () => {
    const { result, pr } = await runWith({ property: ['patch'] });
    expect(result).toEqual({
      outcome: 'skipped',
      reason:
        'dependabot-auto-merge-semver is \'["patch"]\', which is not a known value',
    });
    expect(pr.approvedBy).toEqual([]);
  });

  it('the custom property has an unknown value, with a warning', async () => {
    const { result, pr, log } = await runWith({ property: 'all' });
    expect(result).toEqual({
      outcome: 'skipped',
      reason:
        "dependabot-auto-merge-semver is 'all', which is not a known value",
    });
    expect(log.warnings).toEqual([
      "dependabot-auto-merge-semver has an unknown value 'all'.",
    ]);
    expect(pr.approvedBy).toEqual([]);
    expect(pr.revoked).toBe(false);
  });

  it.each([
    ['client ID', { ...CREDENTIALS, clientId: '' }],
    ['private key', { ...CREDENTIALS, privateKey: '' }],
  ])('the App %s is empty', async (_name, credentials) => {
    const { result, pr } = await runWith({}, event(), credentials);
    expect(result).toEqual({
      outcome: 'skipped',
      reason:
        'no App credentials are configured (app-client-id or app-private-key is empty)',
    });
    expect(pr.approvedBy).toEqual([]);
  });

  it('no installation token, for example the App is not installed, with a warning', async () => {
    const { result, pr, log } = await runWith({
      connectError: new Error('Not Found'),
    });
    expect(result).toEqual({
      outcome: 'skipped',
      reason: 'could not get an App installation token for this repository',
    });
    expect(log.warnings).toEqual([
      'Could not get a token for the App: Not Found',
    ]);
    expect(pr.approvedBy).toEqual([]);
  });

  it('no repository ruleset requires status checks', async () => {
    const { result, pr } = await runWith({
      rules: [{ type: 'required_status_checks', sourceType: 'Enterprise' }],
    });
    expect(result).toEqual({
      outcome: 'skipped',
      reason: 'main has no repository ruleset that requires status checks',
    });
    expect(pr.approvedBy).toEqual([]);
    expect(pr.revoked).toBe(true);
  });

  it('no CODEOWNERS file', async () => {
    const { result, pr } = await runWith({ codeowners: false });
    expect(result).toEqual({
      outcome: 'skipped',
      reason: 'main has no CODEOWNERS file',
    });
    expect(pr.approvedBy).toEqual([]);
    // This skip comes after the App connects, and the run still revokes its
    // token.
    expect(pr.revoked).toBe(true);
  });

  it('the head moved since the event', async () => {
    const { result, pr } = await runWith({ state: { headSha: 'def456' } });
    expect(result).toEqual({
      outcome: 'skipped',
      reason:
        'the pull request has a newer commit; the run for that commit handles it',
    });
    expect(pr.approvedBy).toEqual([]);
  });

  it('neither auto-merge nor a merge queue', async () => {
    const { result, pr } = await runWith({
      state: { autoMergeAllowed: false },
    });
    expect(result).toEqual({
      outcome: 'skipped',
      reason: 'neither auto-merge nor a merge queue is enabled',
    });
    expect(pr.approvedBy).toEqual([]);
  });

  it('the commits carry no update type', async () => {
    const { result, pr } = await runWith({ messages: ['Bump things'] });
    expect(result).toEqual({
      outcome: 'skipped',
      reason: 'the commits carry no semver update type',
    });
    expect(pr.approvedBy).toEqual([]);
  });

  it.each([
    [null, 'version-update:semver-major', 'auto-merge-enabled'],
    ['major', 'version-update:semver-major', 'auto-merge-enabled'],
    ['minor', 'version-update:semver-minor', 'auto-merge-enabled'],
    ['minor', 'version-update:semver-major', 'skipped'],
    ['patch', 'version-update:semver-patch', 'auto-merge-enabled'],
    ['patch', 'version-update:semver-minor', 'skipped'],
  ])('threshold %s with %s is %s', async (property, type, outcome) => {
    const { result, pr } = await runWith({
      property,
      messages: [message(type)],
    });
    expect(result.outcome).toBe(outcome);
    expect(pr.approvedBy).toEqual(outcome === 'skipped' ? [] : [SLUG]);
  });

  it('names the threshold when above it', async () => {
    const { result } = await runWith({
      property: 'patch',
      messages: [message('version-update:semver-minor')],
    });
    expect(result.reason).toBe(
      'a minor update is above the dependabot-auto-merge-semver threshold of patch',
    );
  });
});

describe('run: approves and merges', () => {
  it('approves and enables auto-merge with squash', async () => {
    const { result, pr, log } = await runWith();
    expect(result).toEqual({
      outcome: 'auto-merge-enabled',
      reason: 'a patch update, set to auto-merge (squash)',
    });
    expect(pr.approvedBy).toEqual([SLUG]);
    expect(pr.approvedSha).toBe(HEAD);
    expect(pr.autoMerge).toEqual({ method: 'SQUASH', app: SLUG });
    expect(pr.revoked).toBe(true);
    expect(log.notices).toEqual([
      'a patch update, set to auto-merge (squash).',
    ]);
  });

  it('uses the first allowed method', async () => {
    const { pr } = await runWith({
      state: {
        merge: { settings: { squash: false, merge: false, rebase: true } },
      },
    });
    expect(pr.autoMerge?.method).toBe('REBASE');
  });

  it('does not approve twice', async () => {
    const { result, pr } = await runWith({ state: { approvers: [SLUG] } });
    expect(result.outcome).toBe('auto-merge-enabled');
    expect(pr.approvedBy).toEqual([SLUG]);
  });

  it('still approves when someone else already did', async () => {
    const { pr } = await runWith({ state: { approvers: ['octocat'] } });
    expect(pr.approvedBy).toEqual(['octocat', SLUG]);
  });

  it('joins the merge queue with no method, even without the auto-merge setting', async () => {
    const { result, pr } = await runWith({
      rules: [
        STATUS_CHECKS,
        { type: 'merge_queue', sourceType: 'Organization' },
      ],
      state: { autoMergeAllowed: false },
    });
    expect(result).toEqual({
      outcome: 'enqueued',
      reason: 'a patch update, queued to merge',
    });
    expect(pr.autoMerge?.method).toBe('queue');
  });

  it('joins a merge queue from classic branch protection, which has no ruleset rule', async () => {
    const { result, pr } = await runWith({
      state: { autoMergeAllowed: false, mergeQueueEnabled: true },
    });
    expect(result.outcome).toBe('enqueued');
    expect(pr.autoMerge?.method).toBe('queue');
  });

  it('merges directly when the approval leaves the pull request clean', async () => {
    const github = fakeGitHub({}, 'CLEAN');
    const result = await run(event(), CREDENTIALS, github, recordingLog());
    expect(result).toEqual({
      outcome: 'merged',
      reason: 'a patch update, merged (squash)',
    });
    expect(github.pr.mergedWith).toBe('SQUASH');
    expect(github.pr.autoMerge).toBeNull();
  });

  it('merges directly when already approved and clean', async () => {
    const { result } = await runWith({
      state: { approvers: [SLUG], merge: { mergeStateStatus: 'CLEAN' } },
    });
    expect(result.outcome).toBe('merged');
  });

  it('leaves auto-merge that is already on', async () => {
    const { result, pr } = await runWith({
      state: { approvers: [SLUG] },
      autoMerge: { method: 'MERGE', app: null },
    });
    expect(result).toEqual({
      outcome: 'already-enabled',
      reason: 'auto-merge or the merge queue already has it',
    });
    expect(pr.autoMerge).toEqual({ method: 'MERGE', app: null });
  });

  it('leaves a pull request already in the merge queue', async () => {
    const { result, pr } = await runWith({
      state: { approvers: [SLUG] },
      queued: { app: null },
    });
    expect(result.outcome).toBe('already-enabled');
    expect(pr.queued).toEqual({ app: null });
    expect(pr.autoMerge).toBeNull();
  });

  it('still approves when auto-merge is already on', async () => {
    const { result, pr } = await runWith({
      autoMerge: { method: 'MERGE', app: null },
    });
    expect(result.outcome).toBe('already-enabled');
    expect(pr.approvedBy).toEqual([SLUG]);
  });

  it('approves, then skips when the repository allows no merge method', async () => {
    const { result, pr } = await runWith({
      state: {
        merge: { settings: { squash: false, merge: false, rebase: false } },
      },
    });
    expect(result).toEqual({
      outcome: 'skipped',
      reason: 'the repository allows no merge method',
    });
    expect(pr.approvedBy).toEqual([SLUG]);
    expect(pr.autoMerge).toBeNull();
  });

  it('skips, enabling nothing, when a commit lands before the second read', async () => {
    const { result, pr, log } = await runWith({ pushedDuringRun: 'def456' });
    expect(result).toEqual({
      outcome: 'skipped',
      reason:
        'the pull request has a newer commit; the run for that commit handles it',
    });
    expect(log.warnings).toEqual([]);
    expect(pr.approvedSha).toBe(HEAD);
    expect(pr.autoMerge).toBeNull();
  });

  it.each([
    ['auto-merge', {}, 'BLOCKED'],
    ['the queue', { state: { mergeQueueEnabled: true } }, 'BLOCKED'],
    ['a direct merge', {}, 'CLEAN'],
    [
      'auto-merge, already approved',
      { state: { approvers: [SLUG] } },
      'BLOCKED',
    ],
  ])(
    'pins %s to the head it checked, against a commit after the last read',
    async (_name, world, afterApproval) => {
      const github = fakeGitHub(
        { ...world, pushedBeforeWrite: 'def456' },
        afterApproval,
      );
      const result = await run(event(), CREDENTIALS, github, recordingLog());
      expect(result).toEqual({
        outcome: 'failed-open',
        reason: `the head is def456, not ${HEAD}`,
      });
      expect(github.pr.autoMerge).toBeNull();
      expect(github.pr.mergedWith).toBeNull();
    },
  );
});

describe('run: takes back an auto-merge that no longer qualifies', () => {
  const mine = { method: 'SQUASH', app: SLUG } as const;
  const major = [message('version-update:semver-major')];

  it.each([
    [
      'above the threshold',
      { property: 'minor', messages: major },
      'a major update is above the dependabot-auto-merge-semver threshold of minor',
    ],
    [
      'with no semver update type',
      { messages: ['Bump things'] },
      'the commits carry no semver update type',
    ],
    [
      'on an opted-out repository',
      { property: 'disabled' },
      'dependabot-auto-merge-semver is disabled on this repository',
    ],
  ])(
    'turns off its own auto-merge %s, and says so',
    async (_name, world, reason) => {
      const { result, pr, log } = await runWith({ ...world, autoMerge: mine });
      const said = `${reason}; turned off the auto-merge this App enabled`;
      expect(result).toEqual({ outcome: 'skipped', reason: said });
      expect(log.notices).toEqual([`Skipped: ${said}.`]);
      expect(pr.autoMerge).toBeNull();
      expect(pr.approvedBy).toEqual([]);
    },
  );

  it('turns off its auto-merge and takes it out of the queue it put it in', async () => {
    const { result, pr } = await runWith({
      property: 'minor',
      messages: major,
      autoMerge: mine,
      queued: { app: SLUG },
    });
    expect(result.reason).toBe(
      'a major update is above the dependabot-auto-merge-semver threshold of minor; turned off the auto-merge this App enabled, and took it out of the merge queue this App put it in',
    );
    expect(pr.autoMerge).toBeNull();
    expect(pr.queued).toBeNull();
  });

  it('leaves a person’s auto-merge and queue entry alone', async () => {
    const { result, pr } = await runWith({
      property: 'minor',
      messages: major,
      autoMerge: { method: 'SQUASH', app: null },
      queued: { app: null },
    });
    expect(result.reason).toBe(
      'a major update is above the dependabot-auto-merge-semver threshold of minor',
    );
    expect(pr.autoMerge).toEqual({ method: 'SQUASH', app: null });
    expect(pr.queued).toEqual({ app: null });
  });

  it('leaves it on an opted-out repository when the head moved', async () => {
    const { result, pr } = await runWith({
      property: 'disabled',
      autoMerge: mine,
      state: { headSha: 'def456' },
    });
    expect(result.reason).toBe(
      'dependabot-auto-merge-semver is disabled on this repository',
    );
    expect(pr.autoMerge).toEqual(mine);
  });

  it.each([
    ['opted out', { property: 'disabled' }],
    ['above the threshold', { property: 'minor', messages: major }],
    ['with no semver update type', { messages: ['Bump things'] }],
  ])(
    'fails open, still revoking, when turning it off fails, %s',
    async (_name, world) => {
      const { result, pr } = await runWith({
        ...world,
        autoMerge: mine,
        writeError: new Error('turning off auto-merge: Forbidden'),
      });
      expect(result).toEqual({
        outcome: 'failed-open',
        reason: 'turning off auto-merge: Forbidden',
      });
      expect(pr.revoked).toBe(true);
    },
  );
});

describe('run: a code owner review rule (check 8)', () => {
  const NO_REVIEW =
    'The action did not approve the pull request or enable auto-merge. A person must review it.';
  const WHY_EXEMPT =
    'An App cannot be a code owner. Thus its approval does not satisfy a code owner review. Exempt (`exempt`) is a different type of setting from "Always allow" (`always`) and "For pull requests only" (`pull_request`). It is not a stronger version of them.\n\n' +
    'With those two modes, the ruleset stays in force for the App. The App can override a rule only on a direct merge. Auto-merge and the merge queue never do a direct merge. With `exempt`, GitHub does not evaluate the ruleset for the App. Then auto-merge can complete.';
  const FIX =
    'To fix it, move the rule that requires a code owner review into a separate ruleset. In that ruleset, add the App to the bypass list in `exempt` mode. Keep the required status checks in a different ruleset. An exemption applies to the full ruleset.';
  const detailOf = (problem: string) =>
    [problem, NO_REVIEW, WHY_EXEMPT, FIX].join('\n\n');
  const ALWAYS =
    'The App is on the bypass list in "Always allow" mode (`always`). This mode does not work with auto-merge or the merge queue.';
  const PULL_REQUESTS_ONLY =
    'The App is on the bypass list in "For pull requests only" mode (`pull_request`, which the API gives as `pull_requests_only`). This mode does not work with auto-merge or the merge queue.';
  const notExempt = (name: string) =>
    `the ruleset "${name}" requires a code owner review, and the App is not exempt from it`;

  /** Asserts a skip with no write, and the token revoked. */
  async function expectSkip(world: World, reason: string, detail: string) {
    const { result, pr, log } = await runWith(world);
    expect(result).toEqual({ outcome: 'skipped', reason, detail });
    expect(log.notices).toEqual([`Skipped: ${reason}.`]);
    expect(log.warnings).toEqual([]);
    expect(pr.approvedBy).toEqual([]);
    expect(pr.autoMerge).toBeNull();
    expect(pr.queued).toBeNull();
    expect(pr.mergedWith).toBeNull();
    expect(pr.revoked).toBe(true);
  }

  it('skips when the code owner ruleset also requires status checks', async () => {
    await expectSkip(
      {
        rules: [statusChecksIn(10), codeOwnerRule(10)],
        rulesets: { 10: { name: 'Protect main', bypass: 'never' } },
      },
      'the ruleset "Protect main" requires a code owner review and also requires status checks',
      detailOf(
        'The ruleset "Protect main" requires a code owner review, and it also requires status checks. An exemption from this ruleset also removes the status checks for the App.',
      ),
    );
  });

  it('skips on shared status checks also when the App is exempt, and names a bypass mode that does not work', async () => {
    for (const bypass of ['exempt', null]) {
      await expectSkip(
        {
          rules: [statusChecksIn(10), codeOwnerRule(10)],
          rulesets: { 10: { name: 'Protect main', bypass } },
        },
        'the ruleset "Protect main" requires a code owner review and also requires status checks',
        detailOf(
          'The ruleset "Protect main" requires a code owner review, and it also requires status checks. An exemption from this ruleset also removes the status checks for the App.',
        ),
      );
    }
    await expectSkip(
      {
        rules: [statusChecksIn(10), codeOwnerRule(10)],
        rulesets: { 10: { name: 'Protect main', bypass: 'always' } },
      },
      'the ruleset "Protect main" requires a code owner review and also requires status checks',
      detailOf(
        `The ruleset "Protect main" requires a code owner review, and it also requires status checks. An exemption from this ruleset also removes the status checks for the App. ${ALWAYS}`,
      ),
    );
  });

  it('skips when the code owner rule has its own ruleset and the App is not on its bypass list', async () => {
    await expectSkip(
      {
        rules: [statusChecksIn(10), codeOwnerRule(20)],
        rulesets: { 20: { name: 'Code owners', bypass: 'never' } },
      },
      notExempt('Code owners'),
      detailOf(
        'The ruleset "Code owners" requires a code owner review, and the App is not exempt from it. The API gives `never` for the App, not `exempt`.',
      ),
    );
  });

  it.each([
    ['always', ALWAYS],
    ['pull_requests_only', PULL_REQUESTS_ONLY],
  ])(
    'skips when the App bypasses in %s mode, and names the mode',
    async (bypass, said) => {
      await expectSkip(
        {
          rules: [statusChecksIn(10), codeOwnerRule(20)],
          rulesets: { 20: { name: 'Code owners', bypass } },
        },
        notExempt('Code owners'),
        detailOf(
          `The ruleset "Code owners" requires a code owner review, and the App is not exempt from it. ${said}`,
        ),
      );
    },
  );

  it('skips when the API gives no bypass value, which is not exempt', async () => {
    await expectSkip(
      {
        rules: [statusChecksIn(10), codeOwnerRule(20)],
        rulesets: { 20: { name: 'Code owners', bypass: null } },
      },
      notExempt('Code owners'),
      detailOf(
        'The ruleset "Code owners" requires a code owner review, and the App is not exempt from it. The API gives no bypass value for the App.',
      ),
    );
  });

  it('skips with no ruleset read when a code owner rule has no ruleset ID', async () => {
    await expectSkip(
      { rules: [statusChecksIn(10), codeOwnerRule()], rulesets: {} },
      'a rule that requires a code owner review has no ruleset ID, so the action cannot read its ruleset',
      [
        'A ruleset requires a code owner review, but the API gives no ruleset ID for the rule. The action cannot read that ruleset.',
        NO_REVIEW,
      ].join('\n\n'),
    );
  });

  it('checks each code owner ruleset and skips on the first that fails', async () => {
    await expectSkip(
      {
        rules: [
          statusChecksIn(10),
          codeOwnerRule(20),
          codeOwnerRule(30),
          codeOwnerRule(40),
        ],
        rulesets: {
          20: { name: 'Code owners', bypass: 'exempt' },
          30: { name: 'Org code owners', bypass: 'always' },
          40: { name: 'Last', bypass: 'never' },
        },
      },
      notExempt('Org code owners'),
      detailOf(
        `The ruleset "Org code owners" requires a code owner review, and the App is not exempt from it. ${ALWAYS}`,
      ),
    );
  });

  it('approves and enables auto-merge when the App is exempt from each code owner ruleset', async () => {
    const { result, pr } = await runWith({
      rules: [statusChecksIn(10), codeOwnerRule(20), codeOwnerRule(30)],
      rulesets: {
        20: { name: 'Code owners', bypass: 'exempt' },
        30: { name: 'Org code owners', bypass: 'exempt' },
      },
    });
    expect(result).toEqual({
      outcome: 'auto-merge-enabled',
      reason: 'a patch update, set to auto-merge (squash)',
    });
    expect(pr.approvedBy).toEqual([SLUG]);
    expect(pr.autoMerge).toEqual({ method: 'SQUASH', app: SLUG });
  });

  it('reads no ruleset when no rule requires a code owner review', async () => {
    // The fake has no ruleset, so a read throws and the run fails open.
    const { result, pr } = await runWith({
      rules: [
        statusChecksIn(10),
        { type: 'pull_request', sourceType: 'Repository', rulesetId: 10 },
      ],
      rulesets: {},
    });
    expect(result.outcome).toBe('auto-merge-enabled');
    expect(pr.autoMerge).toEqual({ method: 'SQUASH', app: SLUG });
  });

  it('fails open when the ruleset read fails, and writes nothing', async () => {
    const { result, pr, log } = await runWith({
      rules: [statusChecksIn(10), codeOwnerRule(20)],
      rulesets: {
        20: {
          name: 'Code owners',
          bypass: 'exempt',
          error: new Error('reading the ruleset 20: Not Found'),
        },
      },
    });
    expect(result).toEqual({
      outcome: 'failed-open',
      reason: 'reading the ruleset 20: Not Found',
    });
    expect(log.warnings).toEqual([
      'Failed open, the pull request is not blocked: reading the ruleset 20: Not Found',
    ]);
    expect(pr.approvedBy).toEqual([]);
    expect(pr.autoMerge).toBeNull();
    expect(pr.revoked).toBe(true);
  });

  it('does not take back an auto-merge that this App enabled before', async () => {
    const mine = { method: 'SQUASH', app: SLUG } as const;
    const { result, pr, log } = await runWith({
      rules: [statusChecksIn(10), codeOwnerRule(20)],
      rulesets: { 20: { name: 'Code owners', bypass: 'never' } },
      autoMerge: mine,
      queued: { app: SLUG },
    });
    expect(result).toEqual({
      outcome: 'skipped',
      reason: notExempt('Code owners'),
      detail: detailOf(
        'The ruleset "Code owners" requires a code owner review, and the App is not exempt from it. The API gives `never` for the App, not `exempt`.',
      ),
    });
    expect(pr.autoMerge).toEqual(mine);
    expect(pr.queued).toEqual({ app: SLUG });
    expect(pr.approvedBy).toEqual([]);
    expect(log.notices).toEqual([`Skipped: ${notExempt('Code owners')}.`]);
    expect(pr.revoked).toBe(true);
  });
});

describe('run: never throws', () => {
  it('fails open on a read error, with a warning', async () => {
    const { result, log } = await runWith({
      readError: new Error('reading: Server Error'),
    });
    expect(result).toEqual({
      outcome: 'failed-open',
      reason: 'reading: Server Error',
    });
    expect(log.warnings).toEqual([
      'Failed open, the pull request is not blocked: reading: Server Error',
    ]);
  });

  it('fails open on a write error and still revokes the token', async () => {
    const { result, pr } = await runWith({
      writeError: 'approving: Forbidden',
    });
    expect(result).toEqual({
      outcome: 'failed-open',
      reason: 'approving: Forbidden',
    });
    expect(pr.revoked).toBe(true);
  });
});
