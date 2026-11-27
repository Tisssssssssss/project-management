const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const derive = promisify(scrypt);

async function localAccount(directory) {
  const filename = path.join(directory, 'account.json');
  let account;
  try {
    account = JSON.parse(await fs.readFile(filename, 'utf8'));
    if (!/^[a-f0-9]{64}$/.test(account.hash) || !/^[a-f0-9]{32}$/.test(account.salt) || !account.username) throw Error('本机账号文件无效');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let session, failures = 0, nextAttempt = 0, busy = false;
  return {
    get configured() { return Boolean(account); },
    get unlocked() { return Boolean(session); },
    matches(value) { return Boolean(session && value !== undefined && value === session); },
    lock() { session = undefined; },
    async login({ username, password }) {
      if (busy || Date.now() < nextAttempt) throw Error('请稍候再试');
      const name = typeof username === 'string' ? username.trim() : '';
      if (!name || name.length > 64 || typeof password !== 'string' || password.length > 128) throw Error('请检查账号和密码');
      busy = true;
      try {
        if (!account) {
          if (password.length < 8) throw Error('初始密码至少 8 位');
          const salt = randomBytes(16).toString('hex');
          const hash = (await derive(password, salt, 32)).toString('hex');
          const candidate = { username: name, salt, hash };
          await fs.writeFile(filename, JSON.stringify(candidate), { mode: 0o600, flag: 'wx' });
          account = candidate;
        } else {
          const actual = await derive(password, account.salt, 32);
          if (!timingSafeEqual(actual, Buffer.from(account.hash, 'hex')) || account.username !== name) {
            failures++;
            nextAttempt = Date.now() + Math.min(30000, 500 * 2 ** Math.min(failures, 6));
            throw Error('账号或密码错误');
          }
        }
        failures = 0;
        nextAttempt = 0;
        session = randomBytes(32).toString('hex');
        return session;
      } finally {
        busy = false;
      }
    },
  };
}
module.exports = { localAccount };
