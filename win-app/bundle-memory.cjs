const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { existsSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

async function bundleWindowsMemory(staging) {
  const version = '3.12.10';
  const filename = 'python-' + version + '-embed-amd64.zip';
  const response = await fetch('https://www.python.org/ftp/python/' + version + '/' + filename,
    { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw Error('无法下载 Windows Python 运行时');
  const bytes = Buffer.from(await response.arrayBuffer());
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== '4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3') {
    throw Error('Windows Python 运行时校验失败');
  }
  const archive = path.join(staging, filename);
  const runtime = path.join(staging, 'mem0-runtime');
  await fs.writeFile(archive, bytes);
  const localUv = path.join(os.homedir(), '.local', 'bin', 'uv');
  const uv = existsSync(localUv) ? localUv : 'uv';
  execFileSync(uv, ['run', '--no-project', '--python', '3.12', '-m', 'zipfile', '-e', archive, runtime], { stdio: 'inherit' });
  await fs.writeFile(path.join(runtime, 'python312._pth'), 'python312.zip\n.\nsite-packages\nimport site\n');
  execFileSync(uv, ['pip', 'install', '--target', path.join(runtime, 'site-packages'), '--python-version', version,
    '--python-platform', 'x86_64-pc-windows-msvc', '--only-binary', ':all:', '--requirements',
    path.join(__dirname, '../mac-app/mem0-macos-requirements.txt')], { stdio: 'inherit' });
  return runtime;
}
module.exports = { bundleWindowsMemory };
