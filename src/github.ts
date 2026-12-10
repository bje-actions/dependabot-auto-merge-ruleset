// The Octokit adapter: every GitHub call the action makes, behind the two
// interfaces `run.ts` consumes, so `run.ts` is tested against a fake and this
// file is exercised by the sandbox rollout (the smoke job in ci.yml skips
// before it). Nothing here checks out the repository: every read is an API
// call.
import * as core from '@actions/core';
import { getOctokit } from '@actions/github';
import { createAppAuth } from '@octokit/auth-app';
import { retry } from '@octokit/plugin-retry';
import { throttling } from '@octokit/plugin-throttling';
import { request } from '@octokit/request';
import type { BranchRule, MergeMethod, MergeState } from './policy';

/**
 * How many times a rate limited request is retried before giving up. A wait
 * over 60 seconds also gives up, to stay inside the 4 minute deadline.
 */
export const MAX_RATE_LIMIT_RETRIES = 2;

export interface Repo {
  owner: string;
  repo: string;
}

/** Reads made with the workflow token: `contents: read`, `pull-requests: read`. */
export interface Reader {
  /**
   * The repository's raw value for a custom property (a string, an array or
   * null), or null when it has none. `thresholdOf` decides what it means.
   */
  customProperty(name: string): Promise<unknown>;
  /** Active rules on a branch, from every level. */
  branchRules(branch: string): Promise<BranchRule[]>;
  /** Whether a CODEOWNERS file exists at the ref. The file is not read. */
  hasCodeowners(ref: string): Promise<boolean>;
  /** Commit messages of the pull request, oldest first. */
  commitMessages(number: number): Promise<string[]>;
}

export interface PullRequestState {
  id: string;
  headSha: string;
  /** Logins whose latest review is an approval. An App's login is its slug. */
  approvers: string[];
  /** The repository setting "Allow auto-merge". */
  autoMergeAllowed: boolean;
  /** What gh reads: a queue from a ruleset or from classic branch protection. */
  mergeQueueEnabled: boolean;
  merge: MergeState;
}

/** Calls made as the GitHub App. */
export interface Writer {
  readonly slug: string;
  state(number: number): Promise<PullRequestState>;
  approve(number: number, headSha: string): Promise<void>;
  /**
   * A null method lets a merge queue decide. GitHub refuses when the head is
   * no longer `headSha`, so a newer commit is left to the run for that commit.
   */
  enableAutoMerge(
    pullRequestId: string,
    method: MergeMethod | null,
    headSha: string,
  ): Promise<void>;
  merge(
    pullRequestId: string,
    method: MergeMethod,
    headSha: string,
  ): Promise<void>;
  /** Best effort: the token expires within the hour regardless. */
  revoke(): Promise<void>;
}

export interface Credentials {
  clientId: string;
  privateKey: string;
}

export type Connect = (credentials: Credentials) => Promise<Writer>;

interface ThrottleRequestOptions {
  method?: string | undefined;
  url?: string | undefined;
}

function onRateLimit(
  retryAfter: number,
  options: ThrottleRequestOptions,
  _octokit: unknown,
  retryCount: number,
): boolean {
  const target = `${options.method ?? 'GET'} ${options.url ?? 'unknown'}`;
  if (retryCount >= MAX_RATE_LIMIT_RETRIES || retryAfter > 60) {
    core.warning(`Rate limited on ${target}, giving up.`);
    return false;
  }
  core.warning(`Rate limited on ${target}, retrying in ${retryAfter}s.`);
  return true;
}

function octokitFor(token: string): ReturnType<typeof getOctokit> {
  return getOctokit(
    token,
    { throttle: { onRateLimit, onSecondaryRateLimit: onRateLimit } },
    retry,
    throttling,
  );
}

export function createReader(token: string, repo: Repo): Reader {
  // Built on first use, so a run that skips before any read never needs a token.
  let client: ReturnType<typeof getOctokit> | undefined;
  const lazy = () => {
    client ??= octokitFor(token);
    return client;
  };
  return {
    customProperty: (name) =>
      describe('reading the repository custom properties', async () => {
        const { data } = await lazy().request(
          'GET /repos/{owner}/{repo}/properties/values',
          {
            ...repo,
          },
        );
        const found = data.find((entry) => entry.property_name === name);
        return found === undefined ? null : found.value;
      }),

    branchRules: (branch) =>
      describe(`reading the rules on ${branch}`, async () => {
        const rules = await lazy().paginate(
          'GET /repos/{owner}/{repo}/rules/branches/{branch}',
          {
            ...repo,
            branch,
            per_page: 100,
          },
        );
        return rules.map((rule) => ({
          type: rule.type,
          sourceType:
            (rule as { ruleset_source_type?: string }).ruleset_source_type ??
            '',
        }));
      }),

    hasCodeowners: (ref) =>
      describe('looking for a CODEOWNERS file', async () => {
        try {
          await lazy().request('GET /repos/{owner}/{repo}/codeowners/errors', {
            ...repo,
            ref,
          });
          return true;
        } catch (error) {
          // 404 is the answer for "no CODEOWNERS file", not a failure.
          if (statusOf(error) === 404) return false;
          throw error;
        }
      }),

    commitMessages: (number) =>
      describe('listing the pull request commits', async () => {
        const commits = await lazy().paginate(lazy().rest.pulls.listCommits, {
          ...repo,
          pull_number: number,
          per_page: 100,
        });
        return commits.map((commit) => commit.commit.message);
      }),
  };
}

export const STATE_QUERY = `
  query state($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      autoMergeAllowed
      squashMergeAllowed
      mergeCommitAllowed
      rebaseMergeAllowed
      pullRequest(number: $number) {
        id
        headRefOid
        mergeStateStatus
        isInMergeQueue
        isMergeQueueEnabled
        autoMergeRequest { enabledAt }
        latestReviews(first: 100) { nodes { state author { login } } }
      }
    }
  }
`;

interface StateResponse {
  repository: {
    autoMergeAllowed: boolean;
    squashMergeAllowed: boolean;
    mergeCommitAllowed: boolean;
    rebaseMergeAllowed: boolean;
    pullRequest: {
      id: string;
      headRefOid: string;
      mergeStateStatus: string;
      isInMergeQueue: boolean;
      isMergeQueueEnabled: boolean;
      autoMergeRequest: { enabledAt: string | null } | null;
      latestReviews: {
        nodes: { state: string; author: { login: string } | null }[];
      };
    };
  };
}

/**
 * Mints an installation token for this repository only. The client ID works
 * where `@octokit/auth-app` asks for an App ID.
 */
export function connector(repo: Repo): Connect {
  return async ({ clientId, privateKey }) => {
    const auth = createAppAuth({ appId: clientId, privateKey, request });
    const jwt = (await auth({ type: 'app' })).token;
    const asApp = request.defaults({
      headers: { authorization: `bearer ${jwt}` },
    });
    const app = await asApp('GET /app');
    const installation = await asApp('GET /repos/{owner}/{repo}/installation', {
      ...repo,
    });
    const { token } = await auth({
      type: 'installation',
      installationId: installation.data.id,
      repositoryNames: [repo.repo],
    });
    return createWriter(token, repo, app.data?.slug ?? '');
  };
}

function createWriter(token: string, repo: Repo, slug: string): Writer {
  const octokit = octokitFor(token);
  return {
    slug,

    state: (number) =>
      describe('reading the pull request state', async () => {
        const data = await octokit.graphql<StateResponse>(STATE_QUERY, {
          ...repo,
          number,
        });
        const { pullRequest: pr, ...settings } = data.repository;
        return {
          id: pr.id,
          headSha: pr.headRefOid,
          approvers: pr.latestReviews.nodes
            .filter(
              (review) => review.state === 'APPROVED' && review.author !== null,
            )
            .map((review) => review.author?.login ?? ''),
          autoMergeAllowed: settings.autoMergeAllowed,
          mergeQueueEnabled: pr.isMergeQueueEnabled,
          merge: {
            mergeStateStatus: pr.mergeStateStatus,
            isInMergeQueue: pr.isInMergeQueue,
            autoMergeEnabled: pr.autoMergeRequest !== null,
            settings: {
              squash: settings.squashMergeAllowed,
              merge: settings.mergeCommitAllowed,
              rebase: settings.rebaseMergeAllowed,
            },
          },
        };
      }),

    approve: (number, headSha) =>
      describe('approving the pull request', async () => {
        await octokit.rest.pulls.createReview({
          ...repo,
          pull_number: number,
          commit_id: headSha,
          event: 'APPROVE',
        });
      }),

    enableAutoMerge: (pullRequestId, method, headSha) =>
      describe('enabling auto-merge', async () => {
        await octokit.graphql(
          `mutation auto($id: ID!, $method: PullRequestMergeMethod, $head: GitObjectID!) {
            enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: $method, expectedHeadOid: $head }) {
              clientMutationId
            }
          }`,
          { id: pullRequestId, method, head: headSha },
        );
      }),

    merge: (pullRequestId, method, headSha) =>
      describe('merging the pull request', async () => {
        await octokit.graphql(
          `mutation merge($id: ID!, $method: PullRequestMergeMethod!, $head: GitObjectID!) {
            mergePullRequest(input: { pullRequestId: $id, mergeMethod: $method, expectedHeadOid: $head }) {
              clientMutationId
            }
          }`,
          { id: pullRequestId, method, head: headSha },
        );
      }),

    revoke: async () => {
      try {
        await octokit.request('DELETE /installation/token');
      } catch (error) {
        core.debug(`revoking the installation token: ${messageOf(error)}`);
      }
    },
  };
}

/** Rethrow with the call named, so a bare Octokit message says what failed. */
async function describe<T>(what: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw new Error(`${what}: ${messageOf(error)}`, { cause: error });
  }
}

export function statusOf(error: unknown): number | undefined {
  return typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    typeof error.status === 'number'
    ? error.status
    : undefined;
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
