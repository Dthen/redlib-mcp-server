// Test-run preload: only owned loopback listeners and scratch Unix sockets.
// Ports are registered before a fixture's listening callback can launch a client.
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const root = process.env.REDLIB_TEST_SCRATCH;
const portsFile = process.env.REDLIB_TEST_PORTS;
const auditFile = process.env.REDLIB_TEST_NETWORK_AUDIT;
if (!root || !portsFile || !auditFile) throw new Error('Missing test network guard configuration');
record('guard-loaded', {phase: process.env.REDLIB_TEST_PHASE ?? null});
const scratch = path.resolve(root);
const loopback = host => host === '127.0.0.1' || host === '::1' || host === 'localhost';
function options(args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (first && typeof first === 'object') return first;
  if (typeof first === 'number' || (typeof first === 'string' && /^\d+$/.test(first))) {
    return {port: Number(first), host: typeof args[1] === 'string' ? args[1] : undefined};
  }
  return {path: first};
}
function unixAllowed(value) {
  if (typeof value !== 'string') return false;
  const resolved = path.resolve(value);
  return resolved.startsWith(scratch + path.sep);
}
function record(event, data) {
  fs.appendFileSync(auditFile, JSON.stringify({pid: process.pid, event, ...data}) + '\n');
}
function deny(event, opts) {
  record('denied', {operation: event, host: opts.host ?? null, port: opts.port ?? null, path: opts.path ?? null});
  throw new Error('REDLIB_TEST_NETWORK_DENIED: ' + event);
}
const originalListen = net.Server.prototype.listen;
net.Server.prototype.listen = function(...args) {
  const opts = options(args);
  if (typeof opts.path === 'string') {
    if (!unixAllowed(opts.path)) deny('listen-unix', opts);
    return Reflect.apply(originalListen, this, args);
  }
  if (!loopback(opts.host) || Number(opts.port) !== 0) deny('listen-tcp', opts);
  this.once('listening', () => {
    const address = this.address();
    if (address && typeof address === 'object') {
      fs.appendFileSync(portsFile, String(address.port) + '\n');
      record('listen', {host: address.address, port: address.port});
    }
  });
  return Reflect.apply(originalListen, this, args);
};
const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
  const opts = options(args);
  if (typeof opts.path === 'string') {
    if (!unixAllowed(opts.path)) deny('connect-unix', opts);
    return Reflect.apply(originalConnect, this, args);
  }
  const allowed = new Set(fs.readFileSync(portsFile, 'utf8').trim().split('\n').filter(Boolean).map(Number));
  if (!loopback(opts.host) || !allowed.has(Number(opts.port)) || Number(opts.port) === 8080) deny('connect-tcp', opts);
  record('connect', {host: opts.host, port: Number(opts.port)});
  return Reflect.apply(originalConnect, this, args);
};
