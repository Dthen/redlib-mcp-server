# Redlib CLI and MCP

Read Reddit through your [Redlib](https://github.com/redlib-org/redlib) instance. Requires Node.js 20.18.1+ and Redlib. No Reddit API key.

## Install

In your project:

```sh
npm install /path/to/redlib-mcp-server-2.0.0.tgz
./node_modules/.bin/redlib --help
```

From source: `npm ci && npm run build`. Run `node dist/cli/index.js`, or build a tarball with `npm pack`.

## CLI

```sh
./node_modules/.bin/redlib posts rust --limit 5 --json
```

Add `--help` to a command for options. `--json` writes to stdout; Ctrl+C can leave partial output. Exits: `0` success, `1` failure, `2` usage or config, `130` interrupted.

- `REDLIB_URL`: Redlib URL (default `http://localhost:8080`).
- `REDLIB_PUBLIC_URL`: base for returned links (default `https://www.reddit.com`).

Limits apply to one fetched page. No pagination.

## MCP

Use an absolute path in your client's stdio config:

```json
{
  "mcpServers": {
    "redlib": {
      "command": "/path/to/node_modules/.bin/redlib-mcp-server",
      "env": { "REDLIB_URL": "http://127.0.0.1:8080" }
    }
  }
}
```

From source, use `node` with the absolute path to `dist/index.js`.

[MIT](LICENSE) · Fork of [Devthatdoes/redlib-mcp-server](https://github.com/Devthatdoes/redlib-mcp-server).
