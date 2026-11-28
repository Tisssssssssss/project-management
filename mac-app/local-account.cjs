const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes, randomInt, scrypt, timingSafeEqual, createHmac, createHash } = require('node:crypto');
const { promisify } = require('node:util');

const derive = promisify(scrypt);
const emailAddress = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const isEmail = value => value.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(value);

async function localAccount(directory, sendCode, resume) {
  const filename = path.join(directory, 'account.json');
  let account;
  try {
    account = JSON.parse(await fs.readFile(filename, 'utf8'));
    if (!/^[a-f0-9]{64}$/.test(account.hash) || !/^[a-f0-9]{32}$/.test(account.salt) || !account.username) throw Error('本机账号文件无效');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let session, failures = 0, nextAttempt = 0, busy = false, sending = false, sentAt = 0;
  let sentTimes = [];
  const challenges = new Map();
  const secret = randomBytes(32);
  const digest = (purpose, email, code) => createHmac('sha256', secret).update(JSON.stringify([purpose, email, code])).digest();

  const binding = () => account && createHash('sha256')
    .update(JSON.stringify([account.username, account.salt, account.hash])).digest('hex');
  const mintSession = () => { session = randomBytes(32).toString('hex'); return session; };
  if (resume?.restore(binding())) mintSession();

  function rememberSession() {
    try { resume?.remember(binding()); }
    catch { console.error('无法保存本次开机的登录恢复记录'); }
    return mintSession();
  }

  async function replace(candidate) {
    const temporary = filename + '.' + randomBytes(8).toString('hex') + '.tmp';
    try {
      await fs.writeFile(temporary, JSON.stringify(candidate), { mode: 0o600, flag: 'wx' });
      await fs.rename(temporary, filename);
      account = candidate;
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }

  async function passwordRecord(password) {
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) throw Error('密码长度须为 8 至 128 位');
    const salt = randomBytes(16).toString('hex');
    return { salt, hash: (await derive(password, salt, 32)).toString('hex') };
  }

  function verify(purpose, email, code) {
    const item = challenges.get(purpose);
    if (!item || item.expires <= Date.now() || item.attempts >= 5) throw Error('验证码无效或已过期，请重新发送');
    item.attempts++;
    if (item.email !== email || typeof code !== 'string' || !/^\d{6}$/.test(code) ||
        !timingSafeEqual(item.hash, digest(purpose, email, code))) {
      throw Error('验证码错误，请核对邮件');
    }
    challenges.delete(purpose);
  }

  function requireMail() {
    if (!sendCode) throw Error('尚未配置邮件服务');
  }

  return {
    get configured() { return Boolean(account); },
    get emailBound() { return Boolean(account?.email); },
    get mailReady() { return Boolean(sendCode); },
    setMail(sender) { sendCode = sender; challenges.clear(); },
    get unlocked() { return Boolean(session); },
    matches(value) { return Boolean(session && value !== undefined && value === session); },
    launchSession: () => session,
    enableResume() { if (session) resume?.remember(binding()); },
    lock() { session = undefined; challenges.delete('bind'); resume?.clear(); },
    async requestCode({ purpose, email }, authenticated) {
      requireMail();
      const address = emailAddress(email);
      if (!['setup','bind','reset'].includes(purpose) || !isEmail(address)) throw Error('请填写有效的邮箱');
      if (purpose === 'setup' && account) throw Error('本机账号已经创建');
      if (purpose === 'bind' && (!authenticated || !account || account.email)) throw Error('当前账号无法绑定邮箱');
      const now = Date.now();
      sentTimes = sentTimes.filter(time => now - time < 15 * 60000);
      if (sending || now - sentAt < 60000 || sentTimes.length >= 5) throw Error('发送过于频繁，请稍后重试');
      sentAt = now;
      sentTimes.push(now);
      if (purpose === 'reset' && address !== account?.email) return;
      sending = true;
      const code = String(randomInt(0, 1000000)).padStart(6, '0');
      const boundSession = session;
      challenges.delete(purpose);
      try {
        await sendCode({ email: address, purpose, code });
        if (purpose !== 'bind' || session === boundSession) challenges.set(purpose, {
          email: address, hash: digest(purpose, address, code), expires: Date.now() + 10 * 60000, attempts: 0,
        });
      } finally {
        sending = false;
      }
    },
    async bind({ email, code }, authenticated) {
      requireMail();
      if (busy || !authenticated || !session || !account || account.email) throw Error('当前账号无法绑定邮箱');
      const address = emailAddress(email);
      verify('bind', address, code);
      busy = true;
      try { await replace({ ...account, email: address }); }
      finally { busy = false; }
    },
    async reset({ email, code, password }) {
      requireMail();
      const address = emailAddress(email);
      if (busy || !account?.email || account.email !== address) throw Error('验证码无效或已过期');
      if (typeof password !== 'string' || password.length < 8 || password.length > 128) throw Error('密码长度须为 8 至 128 位');
      verify('reset', address, code);
      busy = true;
      try {
        resume?.clear();
        await replace({ ...account, ...await passwordRecord(password) });
        session = undefined;
        challenges.clear();
        failures = 0;
        nextAttempt = 0;
      } finally { busy = false; }
    },
    async register({ username, password, confirmation, email, code }) {
      requireMail();
      if (busy || account) throw Error('本机已经有账号，请登录');
      const name = typeof username === 'string' ? username.trim() : '';
      const address = emailAddress(email);
      if (!name || name.length > 64 || !isEmail(address)) throw Error('请填写有效的用户名和邮箱');
      if (password !== confirmation) throw Error('两次输入的密码不一致');
      busy = true;
      try {
        const record = await passwordRecord(password);
        verify('setup', address, code);
        await replace({ username: name, ...record, email: address });
        challenges.clear();
        return rememberSession();
      } finally {
        busy = false;
      }
    },
    async login({ username, password }) {
      if (!account) throw Error('尚未注册，请先创建本机账号');
      if (busy || Date.now() < nextAttempt) throw Error('请稍候再试');
      const name = typeof username === 'string' ? username.trim() : '';
      if (!name || name.length > 64 || typeof password !== 'string' || password.length > 128) throw Error('请检查账号和密码');
      busy = true;
      try {
        const actual = await derive(password, account.salt, 32);
        if (!timingSafeEqual(actual, Buffer.from(account.hash, 'hex')) || account.username !== name) {
          failures++;
          nextAttempt = Date.now() + Math.min(30000, 500 * 2 ** Math.min(failures, 6));
          throw Error('账号或密码错误');
        }
        failures = 0;
        nextAttempt = 0;
        challenges.delete('bind');
        return rememberSession();
      } finally {
        busy = false;
      }
    },
  };
}
module.exports = { localAccount };
