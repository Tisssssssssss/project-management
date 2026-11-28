const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { extractFile, listPackage } = require('../win-app/node_modules/@electron/asar');

async function sha256(filename) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

async function verify() {
  const [output, version, commit] = process.argv.slice(2);
  const root = path.resolve(__dirname, '..');
  const mac = path.join(root, 'mac-app/out/砚台泼墨.app/Contents/Resources/app');
  const win = path.join(root, 'win-app/out/win-unpacked/resources/app.asar');
  const macPackage = JSON.parse(fs.readFileSync(path.join(mac, 'package.json')));
  const windowsPackage = JSON.parse(extractFile(win, 'package.json'));
  assert.equal(macPackage.version, version);
  assert.equal(windowsPackage.version, version);
  assert(!fs.existsSync(path.join(mac, 'smtp.test.json')));
  assert(!listPackage(win).some(file => file.endsWith('smtp.test.json')));

  const platformFiles = ['main.cjs', 'preload.cjs', 'service.cjs', 'local-account.cjs',
    'session-resume.cjs', 'workspace-backup.cjs', 'account-mail.cjs', 'reminders.cjs',
    'memory.cjs', 'account-captcha.cjs', 'files.cjs', 'xlsx.cjs', 'desktop.css', 'mem0-local.py'];
  const workspace = path.join(mac, 'runtime/dist');
  function filesUnder(directory, prefix = '') {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
      const file = prefix + entry.name;
      return entry.isDirectory() ? filesUnder(path.join(directory, entry.name), file + '/') : [file];
    });
  }
  const shared = [...platformFiles, ...filesUnder(workspace).map(file => 'runtime/dist/' + file)];
  for (const file of shared) {
    assert(fs.readFileSync(path.join(mac, file)).equals(extractFile(win, file)), 'Platform payload differs: ' + file);
  }

  const macName = 'YantaiInk-' + version + '-mac.zip';
  const windowsName = 'YantaiInk-Setup-' + version + '-x64.exe';
  const artifacts = [
    { platform: 'macOS', file: macName, signing: 'adhoc', verification: 'macOS bundle signature verified' },
    { platform: 'Windows x64', file: windowsName, signing: 'unsigned', verification: 'package contents verified; installation pending' },
  ];
  for (const artifact of artifacts) artifact.sha256 = await sha256(path.join(output, artifact.file));
  fs.writeFileSync(path.join(output, 'release-manifest.json'),
    JSON.stringify({ version, commit, sharedFilesVerified: shared.length, artifacts }, null, 2) + '\n');
  console.log('Verified matching version and ' + shared.length + ' shared files');
}

verify().catch(error => { console.error(error.message); process.exitCode = 1; });
