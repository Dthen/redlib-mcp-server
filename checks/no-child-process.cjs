// Child-only process-creation oracle. Loaded with --require inside each
// exercised native CLI child; the outer test runner is not preloaded.
const fs = require('node:fs');
const childProcess = require('node:child_process');
const { syncBuiltinESMExports } = require('node:module');

const audit = process.env.REDLIB_TEST_PROCESS_AUDIT;
if (!audit) throw new Error('Missing test process audit configuration');

function record(event, method) {
  fs.appendFileSync(audit, JSON.stringify({ pid: process.pid, event, method }) + '\n');
}

record('guard-loaded');

const methods = ['spawn', 'exec', 'execFile', 'fork', 'spawnSync', 'execSync', 'execFileSync'];
for (const method of methods) {
  childProcess[method] = function denied() {
    // Record only the attempted method: never arbitrary argv or environment.
    record('attempted', method);
    throw new Error('REDLIB_TEST_PROCESS_DENIED: ' + method);
  };
}

syncBuiltinESMExports();
