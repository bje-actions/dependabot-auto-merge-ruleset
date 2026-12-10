// A type-only check. `pnpm typecheck` compiles this file, and vitest does not
// collect it, because the name has no `.test` part. Each reserved name must
// fail to compile. If the type allows more names, an unused
// `@ts-expect-error` line fails the typecheck. This file does not find a
// change in the package list. It does not find a call that skips `graphql`.
import type { GraphqlVariables } from '../src/github';

// A normal variable set must compile.
export const accepted: GraphqlVariables = {
  id: 'PR_1',
  mergeMethod: 'SQUASH',
  head: 'abc123',
};

// @ts-expect-error `method` is a reserved name.
export const method: GraphqlVariables = { method: 'SQUASH' };

// @ts-expect-error `baseUrl` is a reserved name.
export const baseUrl: GraphqlVariables = { baseUrl: 'x' };

// @ts-expect-error `url` is a reserved name.
export const url: GraphqlVariables = { url: 'x' };

// @ts-expect-error `headers` is a reserved name.
export const headers: GraphqlVariables = { headers: {} };

// @ts-expect-error `request` is a reserved name.
export const request: GraphqlVariables = { request: {} };

// @ts-expect-error `query` is a reserved name.
export const query: GraphqlVariables = { query: 'x' };

// @ts-expect-error `mediaType` is a reserved name.
export const mediaType: GraphqlVariables = { mediaType: {} };

// @ts-expect-error `operationName` is a reserved name.
export const operationName: GraphqlVariables = { operationName: 'x' };

// A value of `undefined` is also refused.
// @ts-expect-error `method` must be absent.
export const undef: GraphqlVariables = { method: undefined };

declare const withMethod: { id: string; method: string };

// A spread of a typed value with a reserved name is refused.
// @ts-expect-error `method` comes in with the spread.
export const spread: GraphqlVariables = { ...withMethod };
