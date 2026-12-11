// The gates, in sequence, then the approval and the merge. The first gate
// that fails stops the run with `skipped`, and a notice gives its name. `run`
// does not throw: a ruleset can require this check, and the check must not
// block a pull request. Thus each error becomes `failed-open` with a warning.
// The App can set auto-merge on an earlier head of a pull request
// that does not qualify now. `retract` takes back that auto-merge before the
// skip.
import type { Connect, Credentials, Reader, Writer } from './github';
import { messageOf } from './github';
import { updateTypeOf } from './metadata';
import {
  type CodeOwnerBlock,
  codeOwnerBlockOf,
  codeOwnerRulesetsOf,
  DEPENDABOT,
  hasMergeQueue,
  hasRepoStatusChecks,
  isWithin,
  mergePlanOf,
  PROPERTY,
  type Retraction,
  retractionsOf,
  thresholdOf,
} from './policy';
import type { PullRequestState } from './state';
import { codeOwnerDetailOf } from './summary';

export interface PullRequest {
  number: number;
  author: string;
  state: string;
  draft: boolean;
  baseRef: string;
  headSha: string;
}

export interface Event {
  name: string;
  /** Undefined when the event has no pull request. */
  pullRequest: PullRequest | undefined;
}

export interface Log {
  notice(message: string): void;
  warning(message: string): void;
  info(message: string): void;
}

export type Outcome =
  | 'merged'
  | 'auto-merge-enabled'
  | 'enqueued'
  | 'already-enabled'
  | 'skipped'
  | 'failed-open';

export interface Result {
  outcome: Outcome;
  /** The `reason` output: one short sentence. */
  reason: string;
  /**
   * More text for the job summary, after the line. The `reason` output does
   * not include it. Only the code owner gate sets it.
   */
  detail?: string;
}

export interface Deps {
  reader: Reader;
  connect: Connect;
}

const PR_EVENTS = new Set(['pull_request', 'pull_request_target']);

export async function run(
  event: Event,
  credentials: Credentials,
  deps: Deps,
  log: Log,
): Promise<Result> {
  let writer: Writer | undefined;
  try {
    const pr = event.pullRequest;
    if (!PR_EVENTS.has(event.name) || pr === undefined) {
      return skip(log, `${event.name} is not a pull request event`);
    }
    if (pr.author !== DEPENDABOT) {
      return skip(
        log,
        `the pull request author is ${pr.author}, not ${DEPENDABOT}`,
      );
    }
    if (pr.state !== 'open') return skip(log, 'the pull request is not open');
    if (pr.draft) return skip(log, 'the pull request is a draft');

    const threshold = thresholdOf(await deps.reader.customProperty(PROPERTY));
    if (typeof threshold === 'object') {
      log.warning(`${PROPERTY} has an unknown value '${threshold.unknown}'.`);
      return skip(
        log,
        `${PROPERTY} is '${threshold.unknown}', which is not a known value`,
      );
    }
    // A repository that opted out still connects, to take back an auto-merge
    // that the App set up before the opt-out. With no App to connect, it only
    // skips.
    const disabled = threshold === 'disabled';
    const disabledReason = `${PROPERTY} is disabled on this repository`;

    if (credentials.clientId === '' || credentials.privateKey === '') {
      return skip(
        log,
        disabled
          ? disabledReason
          : 'no App credentials are configured (app-client-id or app-private-key is empty)',
      );
    }
    try {
      writer = await deps.connect(credentials);
    } catch (error) {
      if (disabled) return skip(log, disabledReason);
      log.warning(`Could not get a token for the App: ${messageOf(error)}`);
      return skip(
        log,
        'could not get an App installation token for this repository',
      );
    }

    if (disabled) {
      const state = await writer.state(pr.number);
      // A newer commit has its own run, which takes it back.
      if (state.headSha !== pr.headSha) return skip(log, disabledReason);
      // With `await`, a failed call goes to the catch below.
      return await retract(writer, state, log, disabledReason);
    }

    const rules = await deps.reader.branchRules(pr.baseRef);
    if (!hasRepoStatusChecks(rules)) {
      return skip(
        log,
        `${pr.baseRef} has no repository ruleset that requires status checks`,
      );
    }
    // An App cannot be a code owner. Thus a rule that requires a code owner
    // review stops auto-merge. The rule does not stop it when the App is
    // `exempt` from its ruleset, and that ruleset has no status checks. The
    // action passes the rule only when the API gives its ruleset ID.
    // This skip does not take back an earlier auto-merge: a code owner can
    // still approve, and then that auto-merge completes. This check does not
    // find a code owner review from classic branch protection.
    for (const ruleset of codeOwnerRulesetsOf(rules)) {
      const block: CodeOwnerBlock | null =
        ruleset.id === null
          ? { kind: 'no-id' }
          : codeOwnerBlockOf(ruleset, await writer.ruleset(ruleset.id));
      if (block !== null) {
        return skip(log, codeOwnerReasonOf(block), codeOwnerDetailOf(block));
      }
    }
    if (!(await deps.reader.hasCodeowners(pr.baseRef))) {
      return skip(log, `${pr.baseRef} has no CODEOWNERS file`);
    }

    const before = await writer.state(pr.number);
    if (before.headSha !== pr.headSha) return skip(log, NEWER_COMMIT);
    const mergeQueue = hasMergeQueue(rules) || before.mergeQueueEnabled;
    if (!mergeQueue && !before.autoMergeAllowed) {
      return skip(log, 'neither auto-merge nor a merge queue is enabled');
    }

    const update = updateTypeOf(await deps.reader.commitMessages(pr.number));
    if (update === null) {
      return await retract(
        writer,
        before,
        log,
        'the commits carry no semver update type',
      );
    }
    if (!isWithin(update, threshold)) {
      return await retract(
        writer,
        before,
        log,
        `a ${update} update is above the ${PROPERTY} threshold of ${threshold}`,
      );
    }

    let after = before;
    if (!before.approvers.includes(writer.slug)) {
      await writer.approve(pr.number, pr.headSha);
      log.info(`Approved as ${writer.slug}.`);
      after = await writer.state(pr.number);
      if (after.headSha !== pr.headSha) return skip(log, NEWER_COMMIT);
    }

    const plan = mergePlanOf(after.merge, mergeQueue);
    switch (plan.kind) {
      case 'already-enabled':
        return done(
          log,
          'already-enabled',
          'auto-merge or the merge queue already has it',
        );
      case 'enqueue':
        await writer.enableAutoMerge(after.id, null, pr.headSha);
        return done(log, 'enqueued', `a ${update} update, queued to merge`);
      case 'merge':
        await writer.merge(after.id, plan.method, pr.headSha);
        return done(
          log,
          'merged',
          `a ${update} update, merged (${plan.method.toLowerCase()})`,
        );
      case 'auto':
        await writer.enableAutoMerge(after.id, plan.method, pr.headSha);
        return done(
          log,
          'auto-merge-enabled',
          `a ${update} update, set to auto-merge (${plan.method.toLowerCase()})`,
        );
      default:
        return skip(log, 'the repository allows no merge method');
    }
  } catch (error) {
    const reason = messageOf(error);
    log.warning(`Failed open, the pull request is not blocked: ${reason}`);
    return { outcome: 'failed-open', reason };
  } finally {
    await writer?.revoke();
  }
}

const NEWER_COMMIT =
  'the pull request has a newer commit; the run for that commit handles it';

const RETRACTED: Record<Retraction, string> = {
  'disable-auto-merge': 'turned off the auto-merge this App enabled',
  dequeue: 'took it out of the merge queue this App put it in',
};

/**
 * Skips, but first takes back what this App set up on an earlier head of a
 * pull request that does not qualify now. Dependabot can rebuild a pull
 * request in place. Thus a patch update that the App set to auto-merge can
 * become a major update. This function does not change the auto-merge of a
 * person.
 *
 * Neither call takes an expected head. Thus a commit that arrives during the
 * run also loses its auto-merge. That mistake causes no merge, and the run
 * for that commit decides again.
 */
async function retract(
  writer: Writer,
  state: PullRequestState,
  log: Log,
  reason: string,
): Promise<Result> {
  const done: string[] = [];
  for (const step of retractionsOf(state.merge, writer.slug)) {
    if (step === 'disable-auto-merge') await writer.disableAutoMerge(state.id);
    else await writer.dequeue(state.id);
    done.push(RETRACTED[step]);
  }
  return skip(
    log,
    done.length === 0 ? reason : `${reason}; ${done.join(', and ')}`,
  );
}

function codeOwnerReasonOf(block: CodeOwnerBlock): string {
  switch (block.kind) {
    case 'no-id':
      return 'a rule that requires a code owner review has no ruleset ID, so the action cannot read its ruleset';
    case 'status-checks':
      return `the ruleset "${block.ruleset}" requires a code owner review and also requires status checks`;
    case 'not-exempt':
      return `the ruleset "${block.ruleset}" requires a code owner review, and the App is not exempt from it`;
  }
}

/** A `detail` goes in the job summary only, not in the `reason` output. */
function skip(log: Log, reason: string, detail?: string): Result {
  log.notice(`Skipped: ${reason}.`);
  return detail === undefined
    ? { outcome: 'skipped', reason }
    : { outcome: 'skipped', reason, detail };
}

function done(log: Log, outcome: Outcome, reason: string): Result {
  log.notice(`${reason}.`);
  return { outcome, reason };
}
