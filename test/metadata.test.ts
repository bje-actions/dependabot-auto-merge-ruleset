import { describe, expect, it } from 'vitest';
import { updateTypeOf } from '../src/metadata';
import { message } from './helpers';

describe('updateTypeOf', () => {
  it.each([
    ['version-update:semver-patch', 'patch'],
    ['version-update:semver-minor', 'minor'],
    ['version-update:semver-major', 'major'],
  ])('reads %s as %s', (type, expected) => {
    expect(updateTypeOf([message(type)])).toBe(expected);
  });

  it('takes the highest update type of a grouped update', () => {
    expect(
      updateTypeOf([
        message(
          'version-update:semver-patch',
          'version-update:semver-major',
          'version-update:semver-minor',
        ),
      ]),
    ).toBe('major');
  });

  it('reads a message with CRLF line endings', () => {
    expect(
      updateTypeOf([
        message('version-update:semver-minor').replaceAll('\n', '\r\n'),
      ]),
    ).toBe('minor');
  });

  it('uses the first commit that carries a block', () => {
    expect(
      updateTypeOf([
        'Merge branch main into the pull request',
        message('version-update:semver-minor'),
        message('version-update:semver-major'),
      ]),
    ).toBe('minor');
  });

  it('is null when no commit carries a block', () => {
    expect(updateTypeOf(['fix: something', 'chore: else'])).toBeNull();
    expect(updateTypeOf([])).toBeNull();
  });

  it('is null when any dependency has no semver update type', () => {
    expect(
      updateTypeOf([message('version-update:semver-patch', 'null')]),
    ).toBeNull();
    const missing = message('version-update:semver-patch').replace(
      '  update-type: version-update:semver-patch\n',
      '',
    );
    expect(updateTypeOf([missing])).toBeNull();
  });

  it('is null when the block lists no dependencies', () => {
    expect(updateTypeOf(['---\nupdated-dependencies:\n...\n'])).toBeNull();
    expect(
      updateTypeOf(['---\nupdated-dependencies:\n- null\n...\n']),
    ).toBeNull();
  });

  it('is null when the block is not valid YAML', () => {
    expect(
      updateTypeOf(['---\nupdated-dependencies:\n- a: [\n...\n']),
    ).toBeNull();
  });
});
