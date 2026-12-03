import { Writable } from 'node:stream';
import { buildRegistry } from '../src/cli/declaration.js';
import { runCli } from '../src/cli/main.js';

/**
 * RS-2 argument grammar and management matrix M-01…M-18 plus the RS-2-owned
 * intent rows. No HTTP is needed: management and every failure here happens
 * before an operation, and the environment deliberately carries an unusable
 * private base to prove that.
 */

const UNUSABLE_ENV = { REDLIB_URL: 'not a usable url' };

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

async function invoke(argv: string[], env: Record<string, string | undefined> = UNUSABLE_ENV) {
  const stdout = collector();
  const stderr = collector();
  const result = await runCli(argv, {
    registry: buildRegistry(),
    env,
    stdout: stdout.stream,
    stderr: stderr.stream,
  });
  return { ...result, stdout: stdout.text(), stderr: stderr.text() };
}

function expectHumanUsage(result: Awaited<ReturnType<typeof invoke>>, reason: string) {
  expect(result.exitCode).toBe(2);
  expect(result.error_type).toBe('usage');
  expect(result.reason).toBe(reason);
  expect(result.stdout).toBe('');
  expect(result.stderr).toMatch(/^redlib: usage: .+\n$/);
}

function expectJsonUsage(result: Awaited<ReturnType<typeof invoke>>, reason: string) {
  expect(result.exitCode).toBe(2);
  expect(result.error_type).toBe('usage');
  expect(result.reason).toBe(reason);
  expect(result.stderr).toBe('');
  const document = JSON.parse(result.stdout);
  expect(Object.keys(document)).toEqual(['error', 'outcome', 'error_type', 'error_details']);
  expect(document.outcome).toBe('cli_error');
  expect(document.error_type).toBe('usage');
  expect(typeof document.error).toBe('string');
  expect(document.error_details).toEqual({});
}

describe('management matrix — successful paths', () => {
  it('shows root help for empty argv, --help, -h and repeated help', async () => {
    const longHelp = await invoke(['--help']);
    expect(longHelp.exitCode).toBe(0);
    expect(longHelp.stderr).toBe('');
    expect(longHelp.stdout).toContain('Usage: redlib <command> [options]');

    for (const argv of [[], ['-h'], ['--help', '-h', '--help']]) {
      const result = await invoke(argv);
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toBe(longHelp.stdout);
    }
  });

  it('shows version for --version and repeated version', async () => {
    for (const argv of [['--version'], ['--version', '--version']]) {
      const result = await invoke(argv);
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toBe('redlib 2.0.0\n');
    }
  });

  it('keeps help/version plain text with --json', async () => {
    expect((await invoke(['--json', '--help'])).stdout).toContain('Usage: redlib');
    expect((await invoke(['--json', '--version'])).stdout).toBe('redlib 2.0.0\n');
  });

  it('shows command help and skips schema validation, but not applicability', async () => {
    const longHelp = await invoke(['search-posts', '--help']);
    const help = await invoke(['search-posts', '-h']);
    expect(help.exitCode).toBe(0);
    expect(help.stderr).toBe('');
    expect(help.stdout).toBe(longHelp.stdout);
    expect(help.stdout).toContain('Usage: redlib search-posts QUERY [options]');

    const commentsLongHelp = await invoke(['search-comments', '--help']);
    const commentsShortHelp = await invoke(['search-comments', '-h']);
    expect(commentsShortHelp.stdout).toBe(commentsLongHelp.stdout);
    expect(commentsLongHelp.stdout).toContain('Usage: redlib search-comments QUERY [options]');

    const withBadLimit = await invoke(['search-posts', '--help', '--limit=wrong']);
    expect(withBadLimit.exitCode).toBe(0);
    expect(withBadLimit.stdout).toBe(longHelp.stdout);

    const withInapplicable = await invoke(['search-posts', '--help', '--feed', 'all']);
    expectHumanUsage(withInapplicable, 'inapplicable-option:--feed');
  });

  it('never resolves configuration for management, even with an unusable base', async () => {
    for (const argv of [['--help'], ['--version'], ['search-comments', '-h']]) {
      const result = await invoke(argv);
      expect(result.exitCode).toBe(0);
      expect(result.error_type).toBeUndefined();
    }
  });
});

describe('management matrix — failures', () => {
  it('M-11: bare --json is a JSON usage error', async () => {
    expectJsonUsage(await invoke(['--json']), 'missing-command');
  });

  it('M-12: help plus version is usage', async () => {
    expectHumanUsage(await invoke(['--help', '--version']), 'help-version-conflict');
  });

  it('M-13/M-14: version with a command is usage on both sides', async () => {
    expectHumanUsage(await invoke(['--version', 'search-posts']), 'version-with-command');
    expectHumanUsage(await invoke(['search-posts', '--version']), 'version-with-command');
  });

  it('M-15: command help does not bypass inapplicable flags', async () => {
    expectHumanUsage(await invoke(['search-posts', '--help', '--feed', 'all']), 'inapplicable-option:--feed');
  });

  it('M-16/M-17/M-18: unknown options, unknown commands and no-command flags fail', async () => {
    expectHumanUsage(await invoke(['--help', '--bad']), 'unknown-option:--bad');
    expectHumanUsage(await invoke(['--help', 'not-a-command']), 'unknown-command:not-a-command');
    expectHumanUsage(await invoke(['--help', '--limit=10']), 'inapplicable-option:--limit');
  });
});

describe('RS-2 owned intent rows and declaration-wide scan', () => {
  it('uses JSON for unknown options before and after the command', async () => {
    expectJsonUsage(await invoke(['--json', 'search-posts', 'rust', '--bad']), 'unknown-option:--bad');
    expectJsonUsage(await invoke(['search-posts', 'rust', '--bad', '--json']), 'unknown-option:--bad');
  });

  it('root repeated --json plus an unknown option is a JSON usage error', async () => {
    expectJsonUsage(await invoke(['--json', '--json', '--bad']), 'unknown-option:--bad');
  });

  it('row 68: an equals-form literal value does not become JSON intent', async () => {
    const result = await invoke(['search-posts', 'rust', '--author=--json', '--bad']);
    expectHumanUsage(result, 'unknown-option:--bad');
  });

  it('row 69: a space-separated value beginning with - is ambiguous and consumes the candidate', async () => {
    const result = await invoke(['search-posts', 'rust', '--author', '--json']);
    expectHumanUsage(result, 'ambiguous-value:--author');
  });

  it('a wrong-command value flag consumes its candidate but reports inapplicability', async () => {
    expectHumanUsage(
      await invoke(['search-posts', 'rust', '--feed', '--json']),
      'inapplicable-option:--feed'
    );
  });

  it('a missing value before -- stays human because JSON is after the terminator', async () => {
    expectHumanUsage(
      await invoke(['search-posts', 'rust', '--limit', '--', '--json']),
      'missing-value:--limit'
    );
  });

  it('Boolean options reject equals-form values', async () => {
    expectHumanUsage(
      await invoke(['search-posts', 'rust', '--self-post-only=true']),
      'boolean-value:--self-post-only'
    );
    expectHumanUsage(
      await invoke(['search-posts', 'rust', '--json=true']),
      'boolean-value:--json'
    );
  });

  it('rejects duplicate and conflicting operational options', async () => {
    expectHumanUsage(
      await invoke(['search-posts', 'rust', '--limit', '1', '--limit', '2']),
      'duplicate-option:--limit'
    );
    expectHumanUsage(
      await invoke(['search-posts', 'rust', '--self-post-only', '--no-self-post-only']),
      'conflicting-boolean:--self-post-only'
    );
  });

  it('rejects unknown commands before dispatch', async () => {
    expectHumanUsage(await invoke(['unknown', 'rust']), 'unknown-command:unknown');
    expectJsonUsage(await invoke(['--json', 'unknown', 'rust']), 'unknown-command:unknown');
    expectJsonUsage(await invoke(['--json', 'unknown', '--help']), 'unknown-command:unknown');
  });

  it('rejects command-specific flags without a command', async () => {
    expectHumanUsage(await invoke(['--help', '--comment-sort', 'top']), 'inapplicable-option:--comment-sort');
  });

  it('rejects invalid limits, enums and operand counts as usage', async () => {
    expectJsonUsage(await invoke(['search-posts', 'rust', '--limit=abc', '--json']), 'invalid-limit:--limit');
    expectJsonUsage(await invoke(['search-posts', 'rust', '--limit=-1', '--json']), 'invalid-limit:--limit');
    expectJsonUsage(await invoke(['search-posts', 'rust', '--limit=1.5', '--json']), 'invalid-limit:--limit');
    expectJsonUsage(await invoke(['search-posts', 'rust', '--sort', 'wrong', '--json']), 'schema:--sort');
    expectHumanUsage(await invoke(['search-posts']), 'missing-operand:QUERY');
    expectHumanUsage(await invoke(['search-posts', 'rust', 'extra']), 'extra-operand:extra');
  });

  it('accepts large finite integer limits without a safe-integer cap', async () => {
    const result = await invoke(['search-posts', 'rust', '--limit=9007199254740993', '--json']);
    // Parsing succeeds and dispatch proceeds; the unusable base is the only
    // remaining failure, which proves the limit itself was accepted.
    expect(result.exitCode).toBe(2);
    expect(result.error_type).toBe('config');
    expect(result.reason).toBeUndefined();
  });

  it('keeps --json literal when it appears after --', async () => {
    const result = await invoke(['search-posts', '--', '--json']);
    expect(result.exitCode).toBe(2);
    expect(result.error_type).toBe('config');
    expect(result.stderr).toMatch(/^redlib: config: .+\n$/);
  });
});
