import { Writable } from 'node:stream';
import { buildRegistry } from '../src/cli/declaration.js';
import { commandHelp, rootHelp, versionText } from '../src/cli/help.js';
import { runCli } from '../src/cli/main.js';
import { describeField } from '../src/cli/schema-introspect.js';
import { getUserSchema, searchPostsSchema } from '../src/schemas.js';

/** Help is derived from the registry and real schema metadata, not literals. */

function collector(): { stream: Writable; text: () => string } {
  let text = '';
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      text += chunk.toString();
      callback();
    },
  });
  return { stream, text: () => text };
}

async function invoke(argv: string[]) {
  const stdout = collector();
  const stderr = collector();
  const result = await runCli(argv, {
    registry: buildRegistry(),
    env: { REDLIB_URL: 'not a usable url' },
    stdout: stdout.stream,
    stderr: stderr.stream,
  });
  return { ...result, stdout: stdout.text(), stderr: stderr.text() };
}

function commandRows(help: string): string[] {
  const lines = help.split('\n');
  const starts = lines.reduce<number[]>((found, line, index) => {
    if (line === 'Commands:') found.push(index);
    return found;
  }, []);
  expect(starts).toHaveLength(1);
  const rows: string[] = [];
  for (let index = starts[0] + 1; index < lines.length; index += 1) {
    if (lines[index].trim() === '') break;
    rows.push(lines[index]);
  }
  return rows;
}

function commandNames(help: string): string[] {
  return commandRows(help).map((line) => line.trim().split(/ {2,}/)[0]);
}

function editCommandRows(help: string, mutate: (rows: string[]) => string[]): string {
  const lines = help.split('\n');
  const start = lines.indexOf('Commands:');
  expect(start).toBeGreaterThanOrEqual(0);
  let end = start + 1;
  while (end < lines.length && lines[end].trim() !== '') end += 1;
  return [
    ...lines.slice(0, start + 1),
    ...mutate(lines.slice(start + 1, end)),
    ...lines.slice(end),
  ].join('\n');
}

describe('root help', () => {
  const implemented = [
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
  ];

  it('lists exactly the ten implemented commands by whole-token first column', () => {
    const help = rootHelp(buildRegistry());
    expect([...commandNames(help)].sort()).toEqual([...implemented].sort());
    for (const command of implemented) {
      expect(commandNames(help).filter((name) => name === command)).toHaveLength(1);
    }
  });

  it('uses the pinned Commands section row shape', () => {
    for (const row of commandRows(rootHelp(buildRegistry()))) {
      expect(row).toMatch(/^ {2}\S+ {2,}\S/);
    }
  });

  it('does not advertise command-specific flags in root help', () => {
    const help = rootHelp(buildRegistry());
    expect(help).not.toContain('--feed');
    expect(help).not.toContain('--comment-sort');
    expect(help).not.toContain('--listing');
  });

  it('documents environment, exit codes, signals and examples', () => {
    const help = rootHelp(buildRegistry());
    expect(help).toContain('Environment:');
    expect(help).toContain('REDLIB_URL');
    expect(help).toContain('REDLIB_PUBLIC_URL');
    expect(help).toContain('Exit codes:');
    expect(help).toContain('130  Interrupted (Ctrl+C).');
    expect(help).toContain('redlib <command> --help');
    expect(help).toContain('Examples:');
    expect(help).toContain('redlib search-posts rust');
  });

  it('keeps the assertion discriminating against duplicates and omissions', () => {
    const real = rootHelp(buildRegistry());

    const missingWiki = editCommandRows(real, (rows) =>
      rows.filter((row) => row.trim().split(/ {2,}/)[0] !== 'wiki')
    );
    expect(commandNames(missingWiki)).not.toContain('wiki');
    expect(commandNames(missingWiki)).toContain('search-posts');

    const duplicatePost = editCommandRows(real, (rows) =>
      rows.flatMap((row) =>
        row.trim().split(/ {2,}/)[0] === 'post' ? [row, row] : [row]
      )
    );
    expect(commandNames(duplicatePost).filter((name) => name === 'post')).toHaveLength(2);

    // `search-posts` must never satisfy the whole-token command `post`.
    const missingPost = editCommandRows(real, (rows) =>
      rows.filter((row) => row.trim().split(/ {2,}/)[0] !== 'post')
    );
    expect(commandNames(missingPost)).toContain('search-posts');
    expect(commandNames(missingPost)).not.toContain('post');
  });
});

describe('command help', () => {
  it('shows actual enums and defaults for search-posts from the shared schema', () => {
    const spec = buildRegistry().byName.get('search-posts')!;
    const help = commandHelp(spec);

    expect(help).toContain('Usage: redlib search-posts QUERY [options]');
    expect(help).toContain('Choices: relevance, hot, top, new, comments.');
    expect(help).toContain('Default: relevance.');
    expect(help).toContain('Default: 25.');
    expect(help).toContain('--self-post-only, --no-self-post-only  Only return self/text posts (no links); use the negative form to disable.');
  });

  it('does not advertise options that belong only to later commands', () => {
    const help = commandHelp(buildRegistry().byName.get('search-posts')!);
    expect(help).not.toContain('--feed');
    expect(help).not.toContain('--comment-sort');
    expect(help).not.toContain('--listing');
  });

  it('shows the post command with its shared-schema enums and defaults', async () => {
    const spec = buildRegistry().byName.get('post')!;
    const help = commandHelp(spec);
    expect(help).toContain('Usage: redlib post POST_REF [options]');
    expect(help).toContain('Choices: confidence, top, new, controversial, old.');
    expect(help).toContain('Default: 10.');
    expect(help).toContain('--comment-sort');
    expect(help).toContain('--comment-limit');

    const long = await invoke(['post', '--help']);
    const short = await invoke(['post', '-h']);
    expect(long.exitCode).toBe(0);
    expect(long.stderr).toBe('');
    expect(short.exitCode).toBe(0);
    expect(short.stderr).toBe('');
    expect(short.stdout).toBe(long.stdout);
    expect(long.stdout).toBe(`${help}\n`);
  });

  it('makes -h equivalent to --help for all ten implemented commands', async () => {
    for (const spec of buildRegistry().specs) {
      const long = await invoke([spec.id, '--help']);
      const short = await invoke([spec.id, '-h']);
      expect(long.exitCode).toBe(0);
      expect(long.stderr).toBe('');
      expect(short.exitCode).toBe(0);
      expect(short.stderr).toBe('');
      expect(short.stdout).toBe(long.stdout);
      expect(long.stdout).toBe(`${commandHelp(spec)}\n`);
    }
  });
});

describe('schema introspection', () => {
  it('documents every operand and flag meaning from the shared schemas', () => {
    for (const spec of buildRegistry().specs) {
      const help = commandHelp(spec);
      for (const operand of spec.operands) {
        expect(help).toContain(operand.name);
        expect(help).toContain(operand.description);
      }
      for (const flag of spec.flags) {
        const field = (spec.schema as { shape: Record<string, any> }).shape[flag.property];
        const summary = describeField(field);
        if (flag.kind === 'boolean-pair') {
          expect(help).toContain(`--${flag.positive}, --${flag.negative}`);
        } else {
          expect(help).toContain(`--${flag.name} <`);
        }
        if (summary.description && flag.kind !== 'boolean-pair') {
          expect(help).toContain(summary.description.split(' (')[0]);
        }
        if (summary.options) {
          expect(help).toContain(`Choices: ${summary.options.join(', ')}.`);
        }
        if (summary.defaultValue !== undefined) {
          const name = flag.kind === 'value' ? flag.name : flag.positive;
          const line = help.split('\n').find((row) => row.startsWith(`  --${name} `))!;
          expect(line).toContain(`Default: ${String(summary.defaultValue)}.`);
          expect(line.match(/\bdefault\b/gi)).toHaveLength(1);
        }
      }
    }
    const timeFilter = commandHelp(buildRegistry().byName.get('search-posts')!);
    expect(timeFilter).toContain('--time-filter <value>');
    expect(timeFilter).toContain('hour, day, week, month, year, all');
  });

  it('reads a defaulted optional enum', () => {
    const summary = describeField(searchPostsSchema.shape.sort);
    expect(summary.options).toEqual(['relevance', 'hot', 'top', 'new', 'comments']);
    expect(summary.defaultValue).toBe('relevance');
  });

  it('reads a non-defaulted optional enum without inventing a default', () => {
    const summary = describeField(getUserSchema.shape.sort);
    expect(summary.options).toEqual(['hot', 'new', 'top', 'controversial']);
    expect(summary.defaultValue).toBeUndefined();
  });
});

describe('version', () => {
  it('comes from package metadata', () => {
    expect(versionText()).toBe('redlib 2.0.0');
  });
});
