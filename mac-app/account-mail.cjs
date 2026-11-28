const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

async function readConfiguration(directory) {
  try {
    return JSON.parse(await fs.readFile(path.join(directory, 'smtp.json'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('邮箱服务配置无法读取');
    return null;
  }
}

function validate(config) {
  return config && ['host','username','password','from'].every(key =>
    typeof config[key] === 'string' && config[key].trim() && config[key].length <= 512) &&
    [465, 587].includes(config.port) &&
    /^[a-z0-9.-]+$/i.test(config.host) && /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(config.from);
}

function transportFor(config) {
  return require('nodemailer').createTransport({
    host: config.host, port: config.port, secure: config.port === 465, requireTLS: true,
    auth: { user: config.username, pass: config.password },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
  });
}

async function accountMail(directory, unlock) {
  const config = await readConfiguration(directory);
  if (!config) return null;
  const encrypted = typeof config.encryptedPassword === 'string' && Boolean(config.encryptedPassword);
  if (!validate({ ...config, password: encrypted ? 'protected' : config.password })) {
    console.error('邮箱服务配置不完整');
    return null;
  }
  return async ({ email, code, purpose }) => {
    let password = config.password;
    if (encrypted) {
      try {
        password = unlock?.(Buffer.from(config.encryptedPassword, 'base64'));
        if (!password) throw Error();
      } catch {
        throw Error('无法读取邮箱授权码，请授权访问钥匙串或重新配置发信服务。');
      }
    }
    try {
      const title = purpose === 'reset' ? '重置登录密码' : '验证绑定邮箱';
      const result = await transportFor({ ...config, password }).sendMail({
        from: config.from, to: email, subject: '砚台泼墨 · ' + title,
        text: `你的${title}验证码是 ${code}，10 分钟内有效，仅限使用一次。若非本人操作，请忽略本邮件。`,
      });
      if (!result.accepted?.length) throw Error('收件地址未被服务商接受');
    } catch {
      throw Error('邮件服务未接受发送请求，请检查 SMTP 配置后重试。');
    }
  };
}

async function mailSettings(directory) {
  const config = await readConfiguration(directory);
  return config ? { host: config.host, port: config.port, username: config.username, from: config.from } : {};
}

async function saveMailSettings(directory, config, protect) {
  if (!validate(config)) throw Error('请核对 SMTP 地址、端口、用户名、授权码和发件地址。');
  const encoded = protect(config.password).toString('base64');
  const transport = transportFor(config);
  try {
    await transport.verify();
  } catch {
    throw Error('邮件服务连接或认证失败，请检查 SMTP 地址和授权码。');
  } finally {
    transport.close();
  }
  const { host, port, username, from } = config;
  const filename = path.join(directory, 'smtp.json');
  const temporary = filename + '.' + randomBytes(8).toString('hex') + '.tmp';
  try {
    await fs.writeFile(temporary, JSON.stringify({ host, port, username, from, encryptedPassword: encoded }), { mode: 0o600, flag: 'wx' });
    await fs.rename(temporary, filename);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}
module.exports = { accountMail, mailSettings, saveMailSettings };
