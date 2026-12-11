import type { Connect, Reader, Writer } from '../src/github';
import type { BranchRule, MergeMethod } from '../src/policy';
import type { Event, Log, PullRequest } from '../src/run';
import type { PullRequestState } from '../src/state';

export const SLUG = 'bje-merge';
export const HEAD = 'abc123';

/**
 * A Dependabot commit message with the metadata block. The block has one
 * entry for each update type.
 */
export function message(...updateTypes: string[]): string {
  const entries = updateTypes
    .map(
      (type, i) =>
        `- dependency-name: dep-${i}\n  dependency-type: direct:production\n  update-type: ${type}\n`,
    )
    .join('');
  return `Bumps dep-0 from 1.0.0 to 1.1.0.\n\n---\nupdated-dependencies:\n${entries}...\n\nSigned-off-by: dependabot[bot] <support@github.com>\n`;
}

export function pullRequest(overrides: Partial<PullRequest> = {}): PullRequest {
  return {
    number: 7,
    author: 'dependabot[bot]',
    state: 'open',
    draft: false,
    baseRef: 'main',
    headSha: HEAD,
    ...overrides,
  };
}

export function event(
  overrides: Partial<PullRequest> = {},
  name = 'pull_request_target',
): Event {
  return { name, pullRequest: pullRequest(overrides) };
}

export const CREDENTIALS = {
  clientId: 'Iv1.abc',
  privateKey: '-----BEGIN KEY-----',
};

export const STATUS_CHECKS: BranchRule = {
  type: 'required_status_checks',
  sourceType: 'Repository',
};

/** A `pull_request` rule that requires a code owner review. */
export function codeOwnerRule(rulesetId?: number): BranchRule {
  const rule: BranchRule = {
    type: 'pull_request',
    sourceType: 'Organization',
    codeOwnerReview: true,
  };
  if (rulesetId !== undefined) rule.rulesetId = rulesetId;
  return rule;
}

/** A repository rule that requires status checks, in the ruleset `rulesetId`. */
export function statusChecksIn(rulesetId: number): BranchRule {
  return { ...STATUS_CHECKS, rulesetId };
}

/** What the App token reads for one ruleset. */
export interface FakeRuleset {
  name: string;
  /** `current_user_can_bypass`. Null when the API leaves it out. */
  bypass: string | null;
  /** The read of this ruleset throws this error. */
  error?: unknown;
}

export interface World {
  /** The value of the custom property, as the API gives it. */
  property?: unknown;
  rules?: BranchRule[];
  /**
   * The rulesets that the App can read, by ID. The fake throws for an ID
   * that is not here. Thus a test fails if the run reads a ruleset without
   * a cause.
   */
  rulesets?: Record<number, FakeRuleset>;
  codeowners?: boolean;
  messages?: string[];
  connectError?: unknown;
  readError?: unknown;
  writeError?: unknown;
  /**
   * A commit that arrives after the first state read. Later reads show it as
   * the head.
   */
  pushedDuringRun?: string;
  /**
   * A commit that arrives after the last state read, immediately before the
   * first pinned write.
   */
  pushedBeforeWrite?: string;
  /** Auto-merge already on the pull request when the run starts. */
  autoMerge?: Outcome['autoMerge'];
  /** A merge queue entry already there when the run starts. */
  queued?: Outcome['queued'];
  /** The App's view of the pull request, before any write. */
  state?: Partial<Omit<PullRequestState, 'merge'>> & {
    merge?: Partial<
      Pick<PullRequestState['merge'], 'mergeStateStatus' | 'settings'>
    >;
  };
}

/** What is on the pull request after the run. */
export interface Outcome {
  approvedBy: string[];
  /** The commit that has the approval of the App. */
  approvedSha: string | null;
  /**
   * The auto-merge request: its method (`queue` for none), and the App that
   * set it.
   */
  autoMerge: { method: MergeMethod | 'queue'; app: string | null } | null;
  /** The merge queue entry, and the App that queued it. */
  queued: { app: string | null } | null;
  mergedWith: MergeMethod | null;
  revoked: boolean;
  /** The `mergeStateStatus` that the pull request gets after an approval. */
  afterApproval: string;
}

/**
 * A fake of the only system boundary, the GitHub API. It keeps the pull
 * request in memory. Thus a test asserts what is on the pull request after
 * the run, not which calls the run made.
 */
export function fakeGitHub(world: World = {}, afterApproval = 'BLOCKED') {
  const base = world.state ?? {};
  // Auto-merge and the queue are only in `autoMerge` and `queued`. Each state
  // read comes from them, so the next read shows a write.
  const pr: Outcome & {
    state: Omit<PullRequestState, 'approvers' | 'merge'> & {
      merge: Pick<PullRequestState['merge'], 'mergeStateStatus' | 'settings'>;
    };
  } = {
    approvedBy: [...(base.approvers ?? [])],
    approvedSha: null,
    autoMerge: world.autoMerge ?? null,
    queued: world.queued ?? null,
    mergedWith: null,
    revoked: false,
    afterApproval,
    state: {
      id: 'PR_1',
      headSha: HEAD,
      autoMergeAllowed: true,
      mergeQueueEnabled: false,
      ...base,
      merge: {
        mergeStateStatus: 'BLOCKED',
        settings: { squash: true, merge: true, rebase: true },
        ...base.merge,
      },
    },
  };
  const read = async <T>(value: T): Promise<T> => {
    if (world.readError !== undefined) throw world.readError;
    return value;
  };
  const write = async (change: () => void) => {
    if (world.writeError !== undefined) throw world.writeError;
    change();
  };
  /**
   * Like `expectedHeadOid` on GitHub: do not accept a write for a head that
   * is not the current head.
   */
  const pinned = async (headSha: string, change: () => void) => {
    if (world.pushedBeforeWrite !== undefined) {
      pr.state.headSha = world.pushedBeforeWrite;
    }
    if (headSha !== pr.state.headSha) {
      throw new Error(`the head is ${pr.state.headSha}, not ${headSha}`);
    }
    await write(change);
  };
  let reads = 0;
  const reader: Reader = {
    customProperty: () => read(world.property ?? null),
    branchRules: () => read(world.rules ?? [STATUS_CHECKS]),
    hasCodeowners: () => read(world.codeowners ?? true),
    commitMessages: () =>
      read(world.messages ?? [message('version-update:semver-patch')]),
  };
  const writer: Writer = {
    slug: SLUG,
    ruleset: async (id) => {
      const found = world.rulesets?.[id];
      if (found === undefined) throw new Error(`no ruleset ${id}`);
      if (found.error !== undefined) throw found.error;
      return { name: found.name, bypass: found.bypass };
    },
    state: async () => {
      reads += 1;
      if (reads > 1 && world.pushedDuringRun !== undefined) {
        pr.state.headSha = world.pushedDuringRun;
      }
      return {
        ...pr.state,
        approvers: [...pr.approvedBy],
        merge: {
          ...pr.state.merge,
          autoMerge: pr.autoMerge === null ? null : { app: pr.autoMerge.app },
          queued: pr.queued === null ? null : { ...pr.queued },
        },
      };
    },
    approve: (_number, sha) =>
      write(() => {
        pr.approvedBy.push(SLUG);
        pr.approvedSha = sha;
        pr.state.merge.mergeStateStatus = pr.afterApproval;
      }),
    enableAutoMerge: (_id, method, sha) =>
      pinned(sha, () => {
        pr.autoMerge = { method: method ?? 'queue', app: SLUG };
      }),
    merge: (_id, method, sha) =>
      pinned(sha, () => {
        pr.mergedWith = method;
      }),
    // This fake can be stricter than GitHub. It does not accept a call when
    // there is nothing to undo. Thus a test fails if the run calls one of the
    // two without a cause.
    disableAutoMerge: () =>
      write(() => {
        if (pr.autoMerge === null) throw new Error('auto-merge is not on');
        pr.autoMerge = null;
      }),
    dequeue: () =>
      write(() => {
        if (pr.queued === null) throw new Error('not in the merge queue');
        pr.queued = null;
      }),
    revoke: async () => {
      pr.revoked = true;
    },
  };
  const connect: Connect = async () => {
    if (world.connectError !== undefined) throw world.connectError;
    return writer;
  };
  return { reader, connect, pr };
}

export function recordingLog(): Log & {
  notices: string[];
  warnings: string[];
} {
  const notices: string[] = [];
  const warnings: string[] = [];
  return {
    notices,
    warnings,
    notice: (m) => notices.push(m),
    warning: (m) => warnings.push(m),
    info: () => {},
  };
}
