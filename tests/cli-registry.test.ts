import { Writable } from 'node:stream';
import { z } from 'zod';
import {
  buildRegistry,
  findDeclaredFlag,
  productBindings,
  productDeclarations,
  specAcceptsFlag,
} from '../src/cli/declaration.js';
import type { CommandDeclaration, ExecutableBinding } from '../src/cli/declaration.js';
import { rootHelp } from '../src/cli/help.js';
import { runCli } from '../src/cli/main.js';

/** One declaration table, one registry per invocation, all ten implemented specs. */

function commandFirstColumn(help: string): string[] {
  const lines = help.split('\n');
  const start = lines.indexOf('Commands:');
  expect(start).toBeGreaterThanOrEqual(0);
  const names: string[] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lines[index].trim() === '') break;
    names.push(lines[index].trim().split(/ {2,}/)[0]);
  }
  return names;
}

describe('declaration registry', () => {
  it('declares all ten contract commands in order', () => {
    expect(productDeclarations.map((declaration) => declaration.id)).toEqual([
      'search-posts',
      'posts',
      'post',
      'search-subreddits',
      'search-users',
      'subreddit-info',
      'user',
      'front-page',
      'search-comments',
      'wiki',
    ]);
    expect(new Set(productDeclarations.map((declaration) => declaration.id)).size).toBe(10);
  });

  it('computes exactly eleven declaration-wide value flags', () => {
    const registry = buildRegistry();
    expect([...registry.valueFlagNames].sort()).toEqual([
      'author',
      'comment-limit',
      'comment-sort',
      'feed',
      'flair',
      'limit',
      'listing',
      'selftext',
      'sort',
      'subreddit',
      'time-filter',
    ]);
    expect(registry.valueFlagNames.size).toBe(11);
  });

  it('exposes exactly ten executable specs and no stubs', () => {
    const registry = buildRegistry();
    expect(registry.specs.map((spec) => spec.id)).toEqual([
      'search-posts',
      'posts',
      'post',
      'search-subreddits',
      'search-users',
      'subreddit-info',
      'user',
      'front-page',
      'search-comments',
      'wiki',
    ]);
    expect(registry.byName.size).toBe(10);
    expect(registry.byName.get('search-posts')?.binding.operation).toBe('search_posts');
    expect(registry.byName.get('posts')?.binding.operation).toBe('get_posts');
    expect(registry.byName.get('post')?.binding.operation).toBe('get_post');
    expect(registry.byName.get('search-subreddits')?.binding.operation).toBe('search_subreddits');
    expect(registry.byName.get('search-users')?.binding.operation).toBe('search_users');
    expect(registry.byName.get('subreddit-info')?.binding.operation).toBe('get_subreddit_info');
    expect(registry.byName.get('user')?.binding.operation).toBe('get_user');
    expect(registry.byName.get('front-page')?.binding.operation).toBe('get_front_page');
    expect(registry.byName.get('search-comments')?.binding.operation).toBe('search_comments');
    expect(registry.byName.get('wiki')?.binding.operation).toBe('get_wiki_page');
  });

  it('maps each declaration to one operation and keeps operands/flags in one place', () => {
    const registry = buildRegistry();
    const posts = registry.byName.get('search-posts')!;
    expect(posts.operands.map((operand) => operand.property)).toEqual(['query']);
    expect(posts.flags.map((flag) => (flag.kind === 'value' ? flag.name : flag.positive))).toEqual([
      'subreddit',
      'sort',
      'time-filter',
      'limit',
      'flair',
      'author',
      'selftext',
      'self-post-only',
    ]);
    expect(specAcceptsFlag(posts, 'feed')).toBe(false);
    expect(specAcceptsFlag(posts, 'no-self-post-only')).toBe(true);
  });

  it('maps each executable declaration property to its schema keys with multiplicity', () => {
    const registry = buildRegistry();
    let mappedCount = 0;
    for (const spec of registry.specs) {
      const mapped = [
        ...spec.operands.map((operand) => operand.property),
        ...spec.flags.map((flag) => flag.property),
      ].sort();
      const schemaKeys = Object.keys((spec.schema as z.ZodObject<any>).shape).sort();
      expect(mapped).toEqual(schemaKeys);
      expect(mapped).toHaveLength(schemaKeys.length);
      mappedCount += mapped.length;
    }
    expect(mappedCount).toBe(38);
  });

  it('allocates fresh sets, maps and spec objects for every invocation', () => {
    const first = buildRegistry();
    const second = buildRegistry();
    expect(first).not.toBe(second);
    expect(first.valueFlagNames).not.toBe(second.valueFlagNames);
    expect(first.byName).not.toBe(second.byName);
    expect(first.specs[0]).not.toBe(second.specs[0]);
    expect(productDeclarations).toHaveLength(10);
  });

  it('rejects duplicate declaration IDs and bindings naming unknown IDs', () => {
    const duplicate = [...productDeclarations, productDeclarations[0]];
    expect(() => buildRegistry(duplicate, {})).toThrow(/Duplicate command declaration/);

    const binding: ExecutableBinding = { operation: 'search_posts', render: () => '' };
    expect(() => buildRegistry(productDeclarations, { missing: binding })).toThrow(
      /unknown declaration/
    );
    expect(Object.keys(productBindings).sort()).toEqual([
      'front-page',
      'post',
      'posts',
      'search-comments',
      'search-posts',
      'search-subreddits',
      'search-users',
      'subreddit-info',
      'user',
      'wiki',
    ]);
  });

  it('finds operational flags by their declared spellings', () => {
    expect(findDeclaredFlag(productDeclarations, 'time-filter')).toMatchObject({
      kind: 'value',
      property: 't',
    });
    expect(findDeclaredFlag(productDeclarations, 'no-self-post-only')).toMatchObject({
      kind: 'boolean-pair',
      property: 'self_post_only',
    });
    expect(findDeclaredFlag(productDeclarations, 'missing')).toBeUndefined();
  });

  it('accepts an injected declaration and operation through runCli (MC-2)', async () => {
    const probeDeclaration: CommandDeclaration = {
      id: 'test-probe',
      summary: 'Probe extension control.',
      description: 'Test-local declaration; not a product command.',
      operands: [],
      flags: [
        { kind: 'value', name: 'probe-count', property: 'probe_count', converter: 'limit' },
      ],
      schema: z.object({
        probe_count: z.number().min(0).multipleOf(1).default(0),
      }),
    };
    let seen: unknown;
    const probeBinding: ExecutableBinding = {
      execute: async (input) => {
        seen = input;
        return { probe_count: (input as { probe_count: number }).probe_count };
      },
      render: (result) => `probe ${(result as { probe_count: number }).probe_count}`,
    };
    const registry = buildRegistry(
      [...productDeclarations, probeDeclaration],
      { ...productBindings, 'test-probe': probeBinding }
    );
    expect(
      commandFirstColumn(rootHelp(registry)).filter((name) => name === 'test-probe')
    ).toHaveLength(1);

    let stdout = '';
    let stderr = '';
    const deps = (): Parameters<typeof runCli>[1] => ({
      registry,
      env: { REDLIB_URL: 'http://localhost:8080' },
      stdout: new Writable({
        write(chunk, _encoding, callback) {
          stdout += chunk.toString();
          callback();
        },
      }),
      stderr: new Writable({
        write(chunk, _encoding, callback) {
          stderr += chunk.toString();
          callback();
        },
      }),
    });

    const ok = await runCli(['test-probe', '--probe-count=12'], deps());
    expect(ok.exitCode).toBe(0);
    expect(stdout).toBe('probe 12\n');
    expect(stderr).toBe('');
    expect(seen).toEqual({ probe_count: 12 });

    stdout = '';
    stderr = '';
    const bad = await runCli(['test-probe', '--probe-count', '--json'], deps());
    // The value flag consumes `--json` as its candidate, so JSON intent is
    // absent and the arity failure stays human.
    expect(bad.exitCode).toBe(2);
    expect(bad.reason).toBe('ambiguous-value:--probe-count');
    expect(stdout).toBe('');
    expect(stderr).toMatch(/^redlib: usage:/);
    expect(stderr).not.toContain('"outcome"');

    expect(buildRegistry().specs).toHaveLength(10);
  });
});
