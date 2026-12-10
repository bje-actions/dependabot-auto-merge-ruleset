import type { Connect, Reader, Writer } from '../src/github';
import type { BranchRule, MergeMethod } from '../src/policy';
import type { Event, Log, PullRequest } from '../src/run';
import type { PullRequestState } from '../src/state';

export const SLUG = 'bje-merge';
export const HEAD = 'abc123';

/** A Dependabot commit message with the metadata block, one entry per update type. */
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

export interface World {
  /** The raw custom property value, as the API returns it. */
  property?: unknown;
  rules?: BranchRule[];
  codeowners?: boolean;
  messages?: string[];
  connectError?: unknown;
  readError?: unknown;
  writeError?: unknown;
  /** A commit pushed after the first state read: later reads see it as the head. */
  pushedDuringRun?: string;
  /** A commit pushed after the last state read, just before the first pinned write. */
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
  /** The commit the App's approval is on. */
  approvedSha: string | null;
  /** The auto-merge request: its method (`queue` for none), and the App that set it. */
  autoMerge: { method: MergeMethod | 'queue'; app: string | null } | null;
  /** The merge queue entry, and the App that queued it. */
  queued: { app: string | null } | null;
  mergedWith: MergeMethod | null;
  revoked: boolean;
  /** The mergeStateStatus an approval moves the pull request to. */
  afterApproval: string;
}

/**
 * A fake of the one system boundary, the GitHub API, that holds the pull
 * request in memory so a test asserts what is on it afterwards rather than
 * which calls were made.
 */
export function fakeGitHub(world: World = {}, afterApproval = 'BLOCKED') {
  const base = world.state ?? {};
  // Auto-merge and the queue live only in `autoMerge` and `queued`; every
  // state read derives from them, so a write is seen by the next read.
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
  /** As GitHub's expectedHeadOid: refuse a write for a head that is not the current one. */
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
    // Stricter than GitHub may be: refuse when there is nothing to undo, so a
    // test fails if the run calls either one without cause.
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
