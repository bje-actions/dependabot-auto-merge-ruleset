// Reads the semver update type from the metadata block Dependabot writes into
// its commit message, the same source `dependabot/fetch-metadata` parses:
//
//   ---
//   updated-dependencies:
//   - dependency-name: lodash
//     dependency-type: direct:production
//     update-type: version-update:semver-minor
//   ...
//
// No checkout is involved: the messages come from the pull request commits API.
import { parse } from 'yaml';

export const UPDATE_TYPES = ['patch', 'minor', 'major'] as const;
export type UpdateType = (typeof UPDATE_TYPES)[number];

const BLOCK = /^-{3}\s*\n(updated-dependencies:\s*\n[\s\S]*?)^\.{3}\s*$/m;
const SEMVER = /^version-update:semver-(patch|minor|major)$/;

/**
 * The highest update type across every dependency in the first commit
 * message that carries a metadata block; later blocks are not read. Null
 * when no message carries a block, or when that block does not parse, lists
 * no dependencies, or has a dependency with no semver update type: an update
 * the action cannot classify is left to a human rather than guessed.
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
  // Non-empty and every entry matched, so highest is a valid index.
  return UPDATE_TYPES[highest] as UpdateType;
}
