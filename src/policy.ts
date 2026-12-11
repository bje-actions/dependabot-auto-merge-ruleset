// The pure decisions: the meaning of each custom property value, the branch
// rules that pass the gates, and how to merge. This file has no I/O.
import { UPDATE_TYPES, type UpdateType } from './metadata';

export const PROPERTY = 'dependabot-auto-merge-semver';
export const DEPENDABOT = 'dependabot[bot]';

export type Threshold = 'disabled' | UpdateType;

/**
 * The unchanged value of one property from
 * `GET /repos/{o}/{r}/properties/values`. The value can be of any type. It
 * is null when the repository has no value. The function gives the value as
 * is: if the action reads an array as unset, it merges all semver levels.
 */
export function propertyValueOf(
  entries: readonly { property_name: string; value: unknown }[],
  name: string,
): unknown {
  const found = entries.find((entry) => entry.property_name === name);
  return found === undefined ? null : found.value;
}

/**
 * Unset means `major`: all semver updates merge. A value that is not a
 * string is unknown, not unset. For example, a multi-select property gives
 * an array. Thus the action skips, and does not merge all updates.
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
  /** The ID of the ruleset that holds the rule. Absent when the API gives none. */
  rulesetId?: number;
  /** Set for a `pull_request` rule that requires a code owner review. */
  codeOwnerReview?: true;
}

/**
 * One rule from `GET /repos/{o}/{r}/rules/branches/{branch}`. The API can
 * leave out `ruleset_id` and `parameters`. The schema gives no null
 * `ruleset_id`. The type accepts null as a defense, and null counts as absent.
 */
export interface BranchRuleResponse {
  type: string;
  ruleset_source_type?: string;
  ruleset_id?: number | null;
  parameters?: unknown;
}

/**
 * Maps one rule from the API. Only a `pull_request` rule with
 * `require_code_owner_review: true` sets `codeOwnerReview`.
 */
export function branchRuleOf(rule: BranchRuleResponse): BranchRule {
  const result: BranchRule = {
    type: rule.type,
    sourceType: rule.ruleset_source_type ?? '',
  };
  if (typeof rule.ruleset_id === 'number') result.rulesetId = rule.ruleset_id;
  const parameters = rule.parameters;
  if (
    rule.type === 'pull_request' &&
    typeof parameters === 'object' &&
    parameters !== null &&
    'require_code_owner_review' in parameters &&
    parameters.require_code_owner_review === true
  ) {
    result.codeOwnerReview = true;
  }
  return result;
}

/**
 * A ruleset with an active rule that requires a code owner review. The ID
 * is null when the API gives no ruleset ID for that rule. Then the action
 * cannot read the ruleset, and it cannot find its status checks.
 */
export type CodeOwnerRuleset =
  | { id: null }
  | {
      id: number;
      /** True when the same ruleset also requires status checks. */
      statusChecks: boolean;
    };

/**
 * Each ruleset that requires a code owner review, in the sequence of the
 * rules. A ruleset shows one time only. A code owner rule with no ruleset ID
 * gives an entry with a null ID. Thus the gate cannot pass it in silence.
 *
 * Limits: classic branch protection gives no rule here, so this function
 * cannot find its code owner review. Only a `required_status_checks` rule
 * counts as a shared rule.
 */
export function codeOwnerRulesetsOf(
  rules: readonly BranchRule[],
): CodeOwnerRuleset[] {
  const found: CodeOwnerRuleset[] = [];
  for (const rule of rules) {
    if (rule.codeOwnerReview !== true) continue;
    const id = rule.rulesetId;
    if (id === undefined) {
      found.push({ id: null });
      continue;
    }
    if (found.some((entry) => entry.id === id)) continue;
    found.push({
      id,
      statusChecks: rules.some(
        (other) =>
          other.type === 'required_status_checks' && other.rulesetId === id,
      ),
    });
  }
  return found;
}

/**
 * What `GET /repos/{o}/{r}/rulesets/{id}` gives for the App token. The
 * bypass value is the unchanged `current_user_can_bypass`, or null when the
 * API leaves it out.
 */
export interface RulesetAccess {
  name: string;
  bypass: string | null;
}

/** One ruleset from `GET /repos/{o}/{r}/rulesets/{id}`. */
export interface RulesetResponse {
  name: string;
  current_user_can_bypass?: string;
}

/**
 * Maps one ruleset from the API. A missing `current_user_can_bypass` gives
 * null, which is not `exempt`.
 */
export function rulesetAccessOf(data: RulesetResponse): RulesetAccess {
  return { name: data.name, bypass: data.current_user_can_bypass ?? null };
}

/**
 * Why a code owner ruleset stops auto-merge. `status-checks`: the same
 * ruleset also requires status checks. `not-exempt`: the App is not
 * `exempt` from the ruleset. `no-id`: the API gives no ruleset ID for the
 * rule, so the action cannot read the ruleset. `bypass` is the unchanged
 * `current_user_can_bypass` value.
 */
export type CodeOwnerBlock =
  | { kind: 'no-id' }
  | {
      kind: 'status-checks' | 'not-exempt';
      ruleset: string;
      bypass: string | null;
    };

/**
 * The block for one code owner ruleset, or null when the ruleset does not
 * stop auto-merge. The status checks condition comes first. A null or
 * unknown bypass value is not `exempt`.
 */
export function codeOwnerBlockOf(
  ruleset: Extract<CodeOwnerRuleset, { id: number }>,
  access: RulesetAccess,
): CodeOwnerBlock | null {
  const block = { ruleset: access.name, bypass: access.bypass };
  if (ruleset.statusChecks) return { kind: 'status-checks', ...block };
  if (access.bypass !== 'exempt') return { kind: 'not-exempt', ...block };
  return null;
}

/**
 * True when a ruleset on the repository itself requires status checks.
 * Rulesets from a higher level do not count. The repository must require its
 * own checks. If not, an approval and auto-merge can merge an update that
 * has no tests (ADR 001).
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
 * The actor that set up an auto-merge or a merge queue entry. If a GitHub
 * App did it, this is the slug of the App (its GraphQL login). It is null
 * for a person or an unknown actor.
 */
export interface SetBy {
  app: string | null;
}

export interface MergeState {
  mergeStateStatus: string;
  /** The merge queue entry, or null when the pull request is not in it. */
  queued: SetBy | null;
  /** The auto-merge request, or null when auto-merge is off. */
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
 * The plan that matches what `gh pr merge --auto` does
 * (cli/cli pkg/cmd/pr/merge):
 *
 * - A pull request that has auto-merge or a queue entry gets no change
 *   (`already-enabled`).
 * - With a merge queue, set auto-merge with no method. Then the pull request
 *   goes into the queue.
 * - A repository that allows no merge method gets no merge (`no-method`).
 * - A pull request that can merge now merges directly. The API does not
 *   accept auto-merge on a pull request in a clean state.
 * - All other pull requests get auto-merge.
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
 * The steps to take back a merge that this App set up, for a pull request
 * that does not qualify now. First, turn off its auto-merge. Then remove it
 * from the merge queue, so that the auto-merge request cannot put it in the
 * queue again. The steps include only what the App set up. A person keeps
 * their auto-merge or queue entry. An empty slug matches nothing.
 */
export function retractionsOf(state: MergeState, slug: string): Retraction[] {
  if (slug === '') return [];
  const steps: Retraction[] = [];
  if (state.autoMerge?.app === slug) steps.push('disable-auto-merge');
  if (state.queued?.app === slug) steps.push('dequeue');
  return steps;
}

/** The same as `isImmediatelyMergeable` in gh. */
const IMMEDIATELY_MERGEABLE = new Set(['CLEAN', 'HAS_HOOKS', 'UNSTABLE']);
