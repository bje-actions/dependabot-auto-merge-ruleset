// Entry point. Reads the inputs and the event, wires the adapters, and sets
// the outputs. It never calls core.setFailed: a ruleset may require this
// check, and it must never block a pull request.
import * as core from '@actions/core';
import { context } from '@actions/github';
import { connector, createReader, messageOf } from './github';
import { type Result, run } from './run';

/** Below the workflow's 5 minute job timeout, which would fail the check. */
const DEADLINE_MS = 4 * 60 * 1000;

async function main(): Promise<Result> {
  // Not { required: true }: an org without the secrets passes an empty
  // string, and that is a skip, not an error.
  const credentials = {
    clientId: core.getInput('app-client-id').trim(),
    privateKey: core.getInput('app-private-key').trim(),
  };
  const token = core.getInput('token') || process.env.GITHUB_TOKEN || '';
  const repo = context.repo;
  const pr = context.payload.pull_request;
  const event = {
    name: context.eventName,
    pullRequest:
      pr === undefined
        ? undefined
        : {
            number: pr.number,
            author: pr.user?.login ?? '',
            state: pr.state ?? '',
            draft: pr.draft === true,
            baseRef: pr.base?.ref ?? '',
            headSha: pr.head?.sha ?? '',
          },
  };
  return run(
    event,
    credentials,
    { reader: createReader(token, repo), connect: connector(repo) },
    core,
  );
}

function deadline(): { promise: Promise<Result>; clear: () => void } {
  let timer: NodeJS.Timeout | undefined;
  const promise = new Promise<Result>((resolve) => {
    timer = setTimeout(() => {
      const reason = 'the run took longer than 4 minutes';
      core.warning(`Failed open, the pull request is not blocked: ${reason}`);
      resolve({ outcome: 'failed-open', reason });
    }, DEADLINE_MS);
  });
  return { promise, clear: () => clearTimeout(timer) };
}

async function report(result: Result): Promise<void> {
  core.setOutput('outcome', result.outcome);
  core.setOutput('reason', result.reason);
  try {
    await core.summary
      .addHeading('Dependabot auto-merge', 3)
      .addRaw(`<b>${result.outcome}</b>: ${result.reason}`, true)
      .write();
  } catch (error) {
    core.debug(`writing the job summary: ${messageOf(error)}`);
  }
}

const timeout = deadline();
Promise.race([main(), timeout.promise])
  .catch((error: unknown): Result => {
    core.warning(
      `Failed open, the pull request is not blocked: ${messageOf(error)}`,
    );
    return { outcome: 'failed-open', reason: messageOf(error) };
  })
  .then(async (result) => {
    try {
      timeout.clear();
      await report(result);
    } catch (error) {
      // setOutput writes a file and can throw; that must not fail the step.
      core.warning(`Could not report the result: ${messageOf(error)}`);
    }
  })
  // Last in the chain, so it runs even when a handler above throws, and
  // exits before an unhandled rejection could set a non-zero code. The
  // deadline may also have won while a request is still in flight.
  .finally(() => process.exit(0));
