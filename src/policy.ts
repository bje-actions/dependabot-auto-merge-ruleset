// The pure decisions: which custom property value means what, which branch
// rules satisfy the gates, and how to merge. No I/O here.
import { UPDATE_TYPES, type UpdateType } from './metadata';

export const PROPERTY = 'dependabot-auto-merge-semver';
export const DEPENDABOT = 'dependabot[bot]';

export type Threshold = 'disabled' | UpdateType;

/**
 * The raw value of one property from `GET /repos/{o}/{r}/properties/values`,
 * whatever its type, or null when the repository has none. It is passed on
 * as is: reading an array as unset would merge every semver level.
 */
export function propertyValueOf(
  entries: readonly { property_name: string; value: unknown }[],
  name: string,
): unknown {
  const found = entries.find((entry) => entry.property_name === name);
  return found === undefined ? null : found.value;
}

/**
 * Unset means `major`: every semver update merges. A value that is not a
 * string (a multi-select property returns an array) is unknown, not unset,
 * so it skips rather than merging everything.
 */
export function thresholdOf(value: unknown): Threshold | { unknown: string } {
  if (value === null || value === undefined || value === '') return 'major';
  if (typeof value !== 'string') return { unknown: JSON.stringify(value) };
  if (
    value === 'disabled' ||
    (UPDATE_TYPES as readonly string[]).includes(value)
  ) {
    return value as Threshold;
  }
  return { unknown: value };
}

export function isWithin(update: UpdateType, threshold: UpdateType): boolean {
  return UPDATE_TYPES.indexOf(update) <= UPDATE_TYPES.indexOf(threshold);
}

export interface BranchRule {
  type: string;
  /** `Repository`, `Organization` or `Enterprise`. */
  sourceType: string;
}

/**
 * A ruleset on the repository itself that requires status checks. Inherited
 * rulesets do not count: the repository has to require its own checks, or
 * an approval and auto-merge would merge an untested update (ADR 001).
 */
export function hasRepoStatusChecks(rules: readonly BranchRule[]): boolean {
  return rules.some(
    (rule) =>
      rule.type === 'required_status_checks' &&
      rule.sourceType === 'Repository',
  );
}

export function hasMergeQueue(rules: readonly BranchRule[]): boolean {
  return rules.some((rule) => rule.type === 'merge_queue');
}

export type MergeMethod = 'SQUASH' | 'MERGE' | 'REBASE';

export interface MergeSettings {
  squash: boolean;
  merge: boolean;
  rebase: boolean;
}

/** Squash first, then a merge commit, then rebase. */
export function methodOf(settings: MergeSettings): MergeMethod | null {
  if (settings.squash) return 'SQUASH';
  if (settings.merge) return 'MERGE';
  if (settings.rebase) return 'REBASE';
  return null;
}

/**
 * Who set up an auto-merge or a merge queue entry: the GitHub App's slug
 * when a GitHub App did (its GraphQL login), null for a person or an unknown
 * actor.
 */
export interface SetBy {
  app: string | null;
}

export interface MergeState {
  mergeStateStatus: string;
  /** The merge queue entry, null when the pull request is not queued. */
  queued: SetBy | null;
  /** The auto-merge request, null when auto-merge is off. */
  autoMerge: SetBy | null;
  settings: MergeSettings;
}

export type MergePlan =
  | { kind: 'already-enabled' }
  | { kind: 'enqueue' }
  | { kind: 'merge'; method: MergeMethod }
  | { kind: 'auto'; method: MergeMethod }
  | { kind: 'no-method' };

/**
 * What `gh pr merge --auto` does (cli/cli pkg/cmd/pr/merge): with a merge
 * queue, enable auto-merge with no method and the pull request joins the
 * queue; a pull request that can merge now merges directly, because the API
 * refuses auto-merge on one in a clean state; anything else gets auto-merge.
 */
export function mergePlanOf(state: MergeState, mergeQueue: boolean): MergePlan {
  if (state.queued !== null || state.autoMerge !== null)
    return { kind: 'already-enabled' };
  if (mergeQueue) return { kind: 'enqueue' };
  const method = methodOf(state.settings);
  if (method === null) return { kind: 'no-method' };
  if (IMMEDIATELY_MERGEABLE.has(state.mergeStateStatus))
    return { kind: 'merge', method };
  return { kind: 'auto', method };
}

export type Retraction = 'disable-auto-merge' | 'dequeue';

/**
 * How to take back a merge that this App set up, for a pull request that no
 * longer qualifies: turn off its auto-merge, then take it out of the merge
 * queue, so the auto-merge request cannot queue it again. Only what the App
 * set up itself: a person's auto-merge or queue entry is theirs to keep.
 * An empty slug matches nothing.
 */
export function retractionsOf(state: MergeState, slug: string): Retraction[] {
  if (slug === '') return [];
  const steps: Retraction[] = [];
  if (state.autoMerge?.app === slug) steps.push('disable-auto-merge');
  if (state.queued?.app === slug) steps.push('dequeue');
  return steps;
}

/** gh's isImmediatelyMergeable. */
const IMMEDIATELY_MERGEABLE = new Set(['CLEAN', 'HAS_HOOKS', 'UNSTABLE']);
