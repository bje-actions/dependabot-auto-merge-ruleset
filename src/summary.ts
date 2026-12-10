// The job summary line. A success gives no line. A skip or a failed-open run
// gives one line that starts with the warning mark. The text is the same as
// the notice and the warning in run.ts.
import type { Result } from './run';

const MARK = '⚠️';

export function summaryLineOf(result: Result): string | null {
  switch (result.outcome) {
    case 'merged':
    case 'auto-merge-enabled':
    case 'enqueued':
    case 'already-enabled':
      return null;
    case 'skipped':
      return `${MARK} Skipped: ${result.reason}`;
    case 'failed-open':
      return `${MARK} Failed open: ${result.reason}`;
  }
}
