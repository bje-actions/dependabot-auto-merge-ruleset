// The entry point. It reads the inputs and the event, connects the adapters,
// and sets the outputs. It does not call core.setFailed. A ruleset can
// require this check, and the check must not block a pull request.
import * as core from '@actions/core';
import { context } from '@actions/github';
import { connector, createReader, messageOf } from './github';
import { type Result, run } from './run';
import { summaryLineOf } from './summary';

/**
 * Less than the 5 minute timeout of the workflow job. If the job gets to
 * that timeout, the check fails.
 */
const DEADLINE_MS = 4 * 60 * 1000;

async function main(): Promise<Result> {
  // No { required: true }: an org without the secrets gives an empty string.
  // That is a skip, not an error.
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
  const line = summaryLineOf(result);
  if (line === null) {
    return;
  }
  try {
    await core.summary
      .addHeading('Dependabot auto-merge ruleset', 3)
      .addRaw(line, true)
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
      // setOutput writes a file and can throw. That must not make the step
      // fail.
      core.warning(`Could not report the result: ${messageOf(error)}`);
    }
  })
  // This is last in the chain. Thus it runs also when a handler above throws.
  // It exits before an unhandled rejection can set a non-zero code. Also, the
  // time limit can end the race while a request is not complete.
  .finally(() => process.exit(0));
