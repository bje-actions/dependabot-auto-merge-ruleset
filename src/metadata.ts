// Reads the semver update type from the metadata block that Dependabot writes
// into its commit message. `dependabot/fetch-metadata` parses the same source:
//
//   ---
//   updated-dependencies:
//   - dependency-name: lodash
//     dependency-type: direct:production
//     update-type: version-update:semver-minor
//   ...
//
// This file does not use a checkout. The messages come from the API that
// lists the commits of a pull request.
import { parse } from 'yaml';

export const UPDATE_TYPES = ['patch', 'minor', 'major'] as const;
export type UpdateType = (typeof UPDATE_TYPES)[number];

const BLOCK = /^-{3}\s*\n(updated-dependencies:\s*\n[\s\S]*?)^\.{3}\s*$/m;
const SEMVER = /^version-update:semver-(patch|minor|major)$/;

/**
 * The highest update type of all dependencies in the first commit message
 * that has a metadata block. The function does not read the blocks after
 * that one. The result is null when:
 *
 * - no message has a block
 * - the block does not parse
 * - the block lists no dependencies
 * - a dependency has no semver update type.
 *
 * The action does not guess an update type that it cannot classify. It
 * leaves that update to a person.
 */
export function updateTypeOf(messages: readonly string[]): UpdateType | null {
  for (const message of messages) {
    const match = BLOCK.exec(message.replaceAll('\r\n', '\n'));
    if (match?.[1] === undefined) continue;
    return highestOf(match[1]);
  }
  return null;
}

function highestOf(block: string): UpdateType | null {
  let parsed: unknown;
  try {
    parsed = parse(block);
  } catch {
    return null;
  }
  const dependencies = (parsed as { 'updated-dependencies'?: unknown })[
    'updated-dependencies'
  ];
  if (!Array.isArray(dependencies) || dependencies.length === 0) return null;
  let highest = -1;
  for (const dependency of dependencies) {
    const raw = (dependency as { 'update-type'?: unknown } | null)?.[
      'update-type'
    ];
    const level = typeof raw === 'string' ? SEMVER.exec(raw)?.[1] : undefined;
    if (level === undefined) return null;
    highest = Math.max(highest, UPDATE_TYPES.indexOf(level as UpdateType));
  }
  // The list is not empty and all entries match, so `highest` is a valid
  // index.
  return UPDATE_TYPES[highest] as UpdateType;
}
