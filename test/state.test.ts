import { describe, expect, it } from 'vitest';
import { type StateResponse, stateOf } from '../src/state';

const HEAD = '82c593e2b8484730da698167fd4b151ee16041d2';

/**
 * The `STATE_QUERY` answer for bork-ltd/catalog#610. bje-merge set this pull
 * request to auto-merge.
 */
function response(
  overrides: Partial<StateResponse['repository']['pullRequest']> = {},
): StateResponse {
  return {
    repository: {
      autoMergeAllowed: true,
      squashMergeAllowed: true,
      mergeCommitAllowed: false,
      rebaseMergeAllowed: false,
      pullRequest: {
        id: 'PR_kwDOQEBE6s8AAAABVFE4Fw',
        headRefOid: HEAD,
        mergeStateStatus: 'UNKNOWN',
        isInMergeQueue: false,
        isMergeQueueEnabled: false,
        mergeQueueEntry: null,
        autoMergeRequest: {
          enabledBy: { __typename: 'Bot', login: 'bje-merge' },
        },
        latestReviews: {
          nodes: [
            {
              state: 'APPROVED',
              commit: { oid: HEAD },
              author: { login: 'bje-merge' },
            },
          ],
        },
        ...overrides,
      },
    },
  };
}

describe('stateOf', () => {
  it('reads a live answer', () => {
    expect(stateOf(response())).toEqual({
      id: 'PR_kwDOQEBE6s8AAAABVFE4Fw',
      headSha: HEAD,
      approvers: ['bje-merge'],
      autoMergeAllowed: true,
      mergeQueueEnabled: false,
      merge: {
        mergeStateStatus: 'UNKNOWN',
        queued: null,
        autoMerge: { app: 'bje-merge' },
        settings: { squash: true, merge: false, rebase: false },
      },
    });
  });

  it('counts only approvals of the current head, by an author still there', () => {
    const state = stateOf(
      response({
        latestReviews: {
          nodes: [
            {
              state: 'APPROVED',
              commit: { oid: 'old' },
              author: { login: 'a' },
            },
            { state: 'APPROVED', commit: null, author: { login: 'b' } },
            { state: 'APPROVED', commit: { oid: HEAD }, author: null },
            {
              state: 'CHANGES_REQUESTED',
              commit: { oid: HEAD },
              author: { login: 'c' },
            },
            {
              state: 'APPROVED',
              commit: { oid: HEAD },
              author: { login: 'd' },
            },
          ],
        },
      }),
    );
    expect(state.approvers).toEqual(['d']);
  });

  it('reads auto-merge off as null', () => {
    expect(
      stateOf(response({ autoMergeRequest: null })).merge.autoMerge,
    ).toBeNull();
  });

  it.each([
    ['a person', { __typename: 'User', login: 'bje-merge' }],
    ['a deleted account', null],
    ['a Bot with no login', { __typename: 'Bot', login: '' }],
  ])('does not credit an App with auto-merge set by %s', (_name, enabledBy) => {
    expect(
      stateOf(response({ autoMergeRequest: { enabledBy } })).merge.autoMerge,
    ).toEqual({ app: null });
  });

  it('reads the App that queued it', () => {
    const state = stateOf(
      response({
        isInMergeQueue: true,
        mergeQueueEntry: {
          enqueuer: { __typename: 'Bot', login: 'bje-merge' },
        },
      }),
    );
    expect(state.merge.queued).toEqual({ app: 'bje-merge' });
  });

  it('reads a queued pull request whose entry is not readable as queued by nobody known', () => {
    const state = stateOf(
      response({ isInMergeQueue: true, mergeQueueEntry: null }),
    );
    expect(state.merge.queued).toEqual({ app: null });
  });

  it('reads a pull request not in the queue as not queued, whatever the entry says', () => {
    const state = stateOf(
      response({
        isInMergeQueue: false,
        mergeQueueEntry: {
          enqueuer: { __typename: 'Bot', login: 'bje-merge' },
        },
      }),
    );
    expect(state.merge.queued).toBeNull();
  });
});
