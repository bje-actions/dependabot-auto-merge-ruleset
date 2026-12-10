// The job summary. A success gives no summary. A skip or a failed-open run
// gives one line that starts with the warning mark. The line ends with the
// `reason` output. A result with a `detail` gets that text after the line.
import type { CodeOwnerBlock } from './policy';
import type { Result } from './run';

const MARK = '⚠️';

export function summaryLineOf(result: Result): string | null {
  const after = result.detail === undefined ? '' : `\n\n${result.detail}`;
  switch (result.outcome) {
    case 'merged':
    case 'auto-merge-enabled':
    case 'enqueued':
    case 'already-enabled':
      return null;
    case 'skipped':
      return `${MARK} Skipped: ${result.reason}${after}`;
    case 'failed-open':
      return `${MARK} Failed open: ${result.reason}${after}`;
  }
}

const NO_REVIEW =
  'The action did not approve the pull request or enable auto-merge. A person must review it.';

const WHY_EXEMPT = [
  [
    'An App cannot be a code owner. Thus its approval does not satisfy a code owner review.',
    'Exempt (`exempt`) is a different type of setting from "Always allow" (`always`) and "For pull requests only" (`pull_request`).',
    'It is not a stronger version of them.',
  ].join(' '),
  [
    'With those two modes, the ruleset stays in force for the App.',
    'The App can override a rule only on a direct merge.',
    'Auto-merge and the merge queue never do a direct merge.',
    'With `exempt`, GitHub does not evaluate the ruleset for the App. Then auto-merge can complete.',
  ].join(' '),
].join('\n\n');

const FIX = [
  'To fix it, move the rule that requires a code owner review into a separate ruleset.',
  'In that ruleset, add the App to the bypass list in `exempt` mode.',
  'Keep the required status checks in a different ruleset. An exemption applies to the full ruleset.',
].join(' ');

/**
 * The UI name and the bypass mode for the two `current_user_can_bypass`
 * values that name a bypass mode. Other values get no mode sentence.
 */
const MODES = new Map([
  ['always', '"Always allow" mode (`always`)'],
  [
    'pull_requests_only',
    '"For pull requests only" mode (`pull_request`, which the API gives as `pull_requests_only`)',
  ],
]);

/**
 * The sentence for an `always` or `pull_requests_only` bypass value, or
 * null for another value.
 */
function modeOf(bypass: string | null): string | null {
  const mode = MODES.get(bypass ?? '');
  return mode === undefined
    ? null
    : `The App is on the bypass list in ${mode}. This mode does not work with auto-merge or the merge queue.`;
}

/** The bypass sentence for a value that is not `exempt`. */
function notExemptOf(bypass: string | null): string {
  if (bypass === null) return 'The API gives no bypass value for the App.';
  return (
    modeOf(bypass) ?? `The API gives \`${bypass}\` for the App, not \`exempt\`.`
  );
}

function problemOf(block: CodeOwnerBlock): string {
  switch (block.kind) {
    case 'no-id':
      return 'A ruleset requires a code owner review, but the API gives no ruleset ID for the rule. The action cannot read that ruleset.';
    case 'status-checks': {
      const problem = `The ruleset "${block.ruleset}" requires a code owner review, and it also requires status checks. An exemption from this ruleset also removes the status checks for the App.`;
      const mode = modeOf(block.bypass);
      return mode === null ? problem : `${problem} ${mode}`;
    }
    case 'not-exempt':
      return `The ruleset "${block.ruleset}" requires a code owner review, and the App is not exempt from it. ${notExemptOf(block.bypass)}`;
  }
}

/**
 * The job summary text for a code owner skip: the problem, that a person
 * must review, why only `exempt` works, and the fix. It names an `always` or
 * `pull_requests_only` bypass mode, also for a status checks block. A
 * `no-id` block gets only the problem and the review text. An exemption
 * does not give the rule a ruleset ID.
 */
export function codeOwnerDetailOf(block: CodeOwnerBlock): string {
  const parts = [problemOf(block), NO_REVIEW];
  if (block.kind !== 'no-id') parts.push(WHY_EXEMPT, FIX);
  return parts.join('\n\n');
}
