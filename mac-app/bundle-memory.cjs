const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function bundleMemory(resources) {
  const version = '3.12.13';
  const localUv = path.join(os.homedir(), '.local', 'bin', 'uv');
  const uv = fs.existsSync(localUv) ? localUv : 'uv';
  const run = (args) => execFileSync(uv, args, { encoding: 'utf8' }).trim();
  run(['python', 'install', version]);
  const python = fs.realpathSync(run(['python', 'find', '--managed-python', version]));
  const runtime = path.join(resources, 'mem0-runtime');
  execFileSync('/usr/bin/ditto', [path.dirname(path.dirname(python)), runtime]);
  const bundledPython = path.join(runtime, 'bin', 'python3.12');
  run(['pip', 'install', '--python', bundledPython,
    '--target', path.join(runtime, 'lib', 'python3.12', 'site-packages'),
    '--requirements', path.join(__dirname, 'mem0-macos-requirements.txt')]);
  execFileSync(bundledPython, ['-I', '-B', '-c', 'import mem0, qdrant_client, numpy']);
}

module.exports = { bundleMemory };
