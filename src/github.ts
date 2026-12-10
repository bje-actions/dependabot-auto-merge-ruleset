// The Octokit adapter. It holds all GitHub calls that the action makes,
// behind the two interfaces that `run.ts` uses. Thus the tests for `run.ts`
// use a fake. On a Dependabot pull request, the smoke job in ci.yml gets to
// `customProperty` only. The sandbox rollout tests the other calls. This
// file does not check out the repository: each read is an API call.
import * as core from '@actions/core';
import { getOctokit } from '@actions/github';
import { createAppAuth } from '@octokit/auth-app';
import { retry } from '@octokit/plugin-retry';
import { throttling } from '@octokit/plugin-throttling';
import { request } from '@octokit/request';
import {
  type BranchRule,
  branchRuleOf,
  type MergeMethod,
  propertyValueOf,
  type RulesetAccess,
} from './policy';
import {
  type PullRequestState,
  STATE_QUERY,
  type StateResponse,
  stateOf,
} from './state';

/**
 * The maximum number of retries for a request that gets a rate limit. The
 * client also stops when the wait is more than 60 seconds. This keeps the run
 * in the time limit of 4 minutes.
 */
export const MAX_RATE_LIMIT_RETRIES = 2;

/**
 * The names that `@octokit/graphql` keeps as request options. It does not
 * export the list. This copy comes from `NON_VARIABLE_OPTIONS` in
 * `@octokit/graphql` 9.0.6 (`dist-src/graphql.js`). The package is a
 * transitive dependency, so no update prompts a check. Compare this list
 * with `NON_VARIABLE_OPTIONS` after each `@octokit/graphql` update.
 */
type ReservedVariableName =
  | 'method'
  | 'baseUrl'
  | 'url'
  | 'headers'
  | 'request'
  | 'query'
  | 'mediaType'
  | 'operationName';

/**
 * The variables of a GraphQL call. The type refuses the reserved names at
 * compile time. `RequestParameters` in `@octokit/types` allows any name. At
 * run time, the package refuses only `query`, `method` and `url`. It uses the
 * other names as request options, and the variable is lost. The type checks
 * object literals and typed spreads. It does not check a value of type
 * `Record<string, unknown>`, or a computed key of type `string`.
 */
export type GraphqlVariables = Record<string, unknown> & {
  [Name in ReservedVariableName]?: never;
};

/**
 * Sends a GraphQL call. Use it for every GraphQL call in this file. Do not
 * call `octokit.graphql` directly. Then `tsc` finds a reserved variable name.
 */
function graphql<Response = unknown>(
  octokit: Pick<ReturnType<typeof getOctokit>, 'graphql'>,
  query: string,
  variables: GraphqlVariables,
): Promise<Response> {
  return octokit.graphql<Response>(query, variables);
}

export interface Repo {
  owner: string;
  repo: string;
}

/**
 * Reads with the workflow token: `contents: read`, `pull-requests: read`.
 */
export interface Reader {
  /**
   * The unchanged value of a custom property of the repository: a string,
   * an array or null. It is null when the repository has no value.
   * `thresholdOf` finds what the value means.
   */
  customProperty(name: string): Promise<unknown>;
  /** The active rules on a branch, from all levels. */
  branchRules(branch: string): Promise<BranchRule[]>;
  /** True when a CODEOWNERS file is at the ref. This call does not read it. */
  hasCodeowners(ref: string): Promise<boolean>;
  /** The commit messages of the pull request, with the oldest first. */
  commitMessages(number: number): Promise<string[]>;
}

/** The calls that the action makes as the GitHub App. */
export interface Writer {
  readonly slug: string;
  /**
   * The name of a ruleset, and its `current_user_can_bypass` value. The App
   * token makes that value apply to the App. The repository endpoint also
   * gives an org or enterprise ruleset (`includes_parents` is true by
   * default).
   */
  ruleset(id: number): Promise<RulesetAccess>;
  state(number: number): Promise<PullRequestState>;
  approve(number: number, headSha: string): Promise<void>;
  /**
   * A null method lets a merge queue select the method. The call has a pin
   * to `headSha`. If the head is not that commit now, GitHub does not accept
   * the call. Then the call throws and the run fails open. The newer commit
   * gets its own run.
   */
  enableAutoMerge(
    pullRequestId: string,
    method: MergeMethod | null,
    headSha: string,
  ): Promise<void>;
  /** This call has the same pin to `headSha` as `enableAutoMerge`. */
  merge(
    pullRequestId: string,
    method: MergeMethod,
    headSha: string,
  ): Promise<void>;
  /** This call has no pin: GitHub takes no expected head for it. */
  disableAutoMerge(pullRequestId: string): Promise<void>;
  /** Removes the pull request from the merge queue. This call has no pin. */
  dequeue(pullRequestId: string): Promise<void>;
  /**
   * Best effort: a failure gives a warning only. The token expires in less
   * than one hour, also when this call fails.
   */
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
  // `lazy` makes the client at first use. Thus a run that skips before its
  // first read needs no token.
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
        return propertyValueOf(data, name);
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
        return rules.map(branchRuleOf);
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
          // A 404 means "no CODEOWNERS file". It is not a failure.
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

/**
 * Makes a token for the installation, for this repository only. You can use
 * the client ID where `@octokit/auth-app` asks for an App ID.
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

    ruleset: (id) =>
      describe(`reading the ruleset ${id}`, async () => {
        const { data } = await octokit.request(
          'GET /repos/{owner}/{repo}/rulesets/{ruleset_id}',
          { ...repo, ruleset_id: id },
        );
        return {
          name: data.name,
          bypass: data.current_user_can_bypass ?? null,
        };
      }),

    state: (number) =>
      describe('reading the pull request state', async () => {
        const data = await graphql<StateResponse>(octokit, STATE_QUERY, {
          ...repo,
          number,
        });
        return stateOf(data);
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
        await graphql(
          octokit,
          `mutation auto($id: ID!, $mergeMethod: PullRequestMergeMethod, $head: GitObjectID!) {
            enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: $mergeMethod, expectedHeadOid: $head }) {
              clientMutationId
            }
          }`,
          { id: pullRequestId, mergeMethod: method, head: headSha },
        );
      }),

    merge: (pullRequestId, method, headSha) =>
      describe('merging the pull request', async () => {
        await graphql(
          octokit,
          `mutation merge($id: ID!, $mergeMethod: PullRequestMergeMethod!, $head: GitObjectID!) {
            mergePullRequest(input: { pullRequestId: $id, mergeMethod: $mergeMethod, expectedHeadOid: $head }) {
              clientMutationId
            }
          }`,
          { id: pullRequestId, mergeMethod: method, head: headSha },
        );
      }),

    disableAutoMerge: (pullRequestId) =>
      describe('turning off auto-merge', async () => {
        await graphql(
          octokit,
          `mutation disable($id: ID!) {
            disablePullRequestAutoMerge(input: { pullRequestId: $id }) {
              clientMutationId
            }
          }`,
          { id: pullRequestId },
        );
      }),

    dequeue: (pullRequestId) =>
      describe('taking the pull request out of the merge queue', async () => {
        await graphql(
          octokit,
          `mutation dequeue($id: ID!) {
            dequeuePullRequest(input: { id: $id }) {
              clientMutationId
            }
          }`,
          { id: pullRequestId },
        );
      }),

    revoke: async () => {
      try {
        await octokit.request('DELETE /installation/token');
      } catch (error) {
        core.warning(
          `Could not revoke the App installation token: ${messageOf(error)}`,
        );
      }
    },
  };
}

/**
 * Throws the error again with the name of the call. An Octokit message alone
 * does not tell what failed.
 */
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
