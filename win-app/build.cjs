const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { build, Platform, Arch } = require('electron-builder');

const root = path.resolve(__dirname, '..');
const desktop = path.join(root, 'mac-app');
const { version, devDependencies, dependencies } = require('../mac-app/package.json');

async function packageWindows() {
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), 'yantai-windows-'));
  try {
    const app = path.join(staging, 'app');
    await fs.mkdir(app);
    const memoryRuntime = await require('./bundle-memory.cjs').bundleWindowsMemory(staging);
    const runtimeFiles = [
      'main.cjs', 'preload.cjs', 'files.cjs', 'workspace-backup.cjs',
      'service.cjs', 'local-account.cjs', 'session-resume.cjs', 'account-mail.cjs', 'account-captcha.cjs', 'reminders.cjs', 'memory.cjs', 'mem0-local.py', 'xlsx.cjs', 'desktop.css',
    ];
    await Promise.all(runtimeFiles.map(file => fs.copyFile(path.join(desktop, file), path.join(app, file))));
    await fs.writeFile(path.join(app, 'package.json'), JSON.stringify({
      name: 'yantai-ink',
      version,
      description: '砚台泼墨项目工作台',
      main: 'main.cjs',
      private: true,
      dependencies,
    }));
    await fs.cp(path.join(desktop, 'node_modules', 'nodemailer'), path.join(app, 'node_modules', 'nodemailer'), { recursive: true });
    await fs.cp(path.join(root, 'dist'), path.join(app, 'runtime', 'dist'), {
      recursive: true,
      filter: source => !/(preview|qingyuan-)|^v7\.js$|^\./.test(path.basename(source)),
    });
    const artifacts = await build({
      projectDir: app,
      targets: Platform.WINDOWS.createTarget('nsis', Arch.x64),
      config: {
        appId: 'local.yantai.ink',
        productName: '砚台泼墨',
        electronVersion: devDependencies.electron,
        directories: { output: path.join(__dirname, 'out') },
        npmRebuild: false,
        asarUnpack: ['mem0-local.py'],
        extraResources: [{ from: memoryRuntime, to: 'mem0-runtime' }],
        win: {
          executableName: 'YantaiInk',
          icon: path.join(root, 'dist', 'brand-yantai', 'mark.svg'),
          signExecutable: false,
        },
        nsis: {
          artifactName: 'YantaiInk-Setup-${version}-${arch}.${ext}',
          oneClick: true,
          perMachine: false,
          shortcutName: '砚台泼墨',
          language: '2052',
          installerLanguages: ['zh_CN', 'en_US'],
        },
      },
    });
    for (const artifact of artifacts) console.log(artifact);
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

packageWindows().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
