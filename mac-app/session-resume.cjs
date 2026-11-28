const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');

function systemScope() {
  try {
    const run = (file, args) => execFileSync(file, args, { encoding: 'utf8', timeout: 4500, windowsHide: true }).trim();
    if (process.platform === 'darwin') {
      const uid = process.getuid();
      const boot = run('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid']);
      const session = run('/bin/launchctl', ['print', 'gui/' + uid]).match(/^\s*asid = (\d+)\s*$/m)?.[1];
      if (/^[\da-f-]{36}$/i.test(boot) && session) return ['mac', uid, boot, session].join(':');
    }
    if (process.platform === 'win32') {
      const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const command = "$ErrorActionPreference='Stop';" +
        '$identity=[Security.Principal.WindowsIdentity]::GetCurrent();' +
        "$login=@($identity.Groups | Where-Object {$_.Value -match '^S-1-5-5-\\d+-\\d+$'});" +
        'if($login.Count -ne 1){exit 1};' +
        '$boot=(Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime().Ticks;' +
        'Write-Output ($identity.User.Value + ":" + $login[0].Value + ":" + $boot)';
      const scope = run(powershell, ['-NoProfile', '-NonInteractive', '-Command', command]);
      if (/^S-1-[\d-]+:S-1-5-5-\d+-\d+:\d+$/.test(scope)) return 'win:' + scope;
    }
  } catch {
    // Without a reliable OS scope, the regular login flow is used.
  }
  return null;
}

function sessionResume(directory, storage, scope = systemScope()) {
  const ticket = path.join(directory, 'session-resume.bin');
  const disabled = path.join(directory, 'session-resume.disabled');
  let available = false;
  try { available = Boolean(scope && storage.isEncryptionAvailable()); } catch {}
  const clear = () => fs.rmSync(ticket, { force: true });
  const enabled = () => !fs.existsSync(disabled);
  return {
    state: () => ({ available, enabled: enabled() }),
    update(value) {
      if (typeof value !== 'boolean') throw Error('请选择有效的登录设置');
      if (value) {
        if (!available) throw Error('当前系统登录会话无法使用自动恢复');
        fs.rmSync(disabled, { force: true });
      } else {
        fs.writeFileSync(disabled, '', { mode: 0o600 });
        clear();
      }
    },
    clear,
    restore(binding) {
      if (available && enabled() && binding) {
        try {
          const saved = JSON.parse(storage.decryptString(fs.readFileSync(ticket)));
          if (saved.scope === scope && saved.binding === binding) return true;
        } catch {}
      }
      try { clear(); } catch {}
      return false;
    },
    remember(binding) {
      if (!available || !enabled()) return;
      const temporary = ticket + '.' + randomBytes(8).toString('hex');
      try {
        fs.writeFileSync(temporary, storage.encryptString(JSON.stringify({ scope, binding })), { mode: 0o600, flag: 'wx' });
        fs.renameSync(temporary, ticket);
      } finally {
        fs.rmSync(temporary, { force: true });
      }
    },
  };
}
module.exports = { sessionResume };
