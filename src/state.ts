// The pull request as the App reads it: one GraphQL query and its parser.
// The parser is pure, so the tests cover what each field means; `github.ts`
// only sends the query.
import type { MergeState, SetBy } from './policy';

export interface PullRequestState {
  id: string;
  headSha: string;
  /**
   * Logins whose latest review is an approval of the current head. An App's
   * login is its slug. An approval of an older commit does not count: with
   * "require approval of the most recent reviewable push", a reviewer has
   * to approve again after that push (GitHub docs, About protected branches).
   */
  approvers: string[];
  /** The repository setting "Allow auto-merge". */
  autoMergeAllowed: boolean;
  /** What gh reads: a queue from a ruleset or from classic branch protection. */
  mergeQueueEnabled: boolean;
  merge: MergeState;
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
        mergeQueueEntry { enqueuer { __typename login } }
        autoMergeRequest { enabledBy { __typename login } }
        latestReviews(first: 100) {
          nodes { state commit { oid } author { login } }
        }
      }
    }
  }
`;

/** A GraphQL `Actor`; null when the account is gone. */
export type Actor = { __typename: string; login: string } | null;

export interface StateResponse {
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
      mergeQueueEntry: { enqueuer: Actor } | null;
      autoMergeRequest: { enabledBy: Actor } | null;
      latestReviews: {
        nodes: {
          state: string;
          commit: { oid: string } | null;
          author: { login: string } | null;
        }[];
      };
    };
  };
}

export function stateOf(data: StateResponse): PullRequestState {
  const { pullRequest: pr, ...settings } = data.repository;
  const approvers: string[] = [];
  for (const review of pr.latestReviews.nodes) {
    if (
      review.state === 'APPROVED' &&
      review.commit?.oid === pr.headRefOid &&
      review.author !== null
    ) {
      approvers.push(review.author.login);
    }
  }
  return {
    id: pr.id,
    headSha: pr.headRefOid,
    approvers,
    autoMergeAllowed: settings.autoMergeAllowed,
    mergeQueueEnabled: pr.isMergeQueueEnabled,
    merge: {
      mergeStateStatus: pr.mergeStateStatus,
      queued: pr.isInMergeQueue
        ? setBy(pr.mergeQueueEntry?.enqueuer ?? null)
        : null,
      autoMerge:
        pr.autoMergeRequest === null
          ? null
          : setBy(pr.autoMergeRequest.enabledBy),
      settings: {
        squash: settings.squashMergeAllowed,
        merge: settings.mergeCommitAllowed,
        rebase: settings.rebaseMergeAllowed,
      },
    },
  };
}

/** A GitHub App is a `Bot` whose login is its slug; anyone else is not one. */
function setBy(actor: Actor): SetBy {
  return {
    app:
      actor !== null && actor.__typename === 'Bot' && actor.login !== ''
        ? actor.login
        : null,
  };
}
