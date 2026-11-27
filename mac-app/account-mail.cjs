const fs = require('node:fs/promises');
const path = require('node:path');

async function accountMail(directory) {
  let config;
  try {
    config = JSON.parse(await fs.readFile(path.join(directory, 'smtp.json'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('邮箱服务配置无法读取');
    return null;
  }
  if (!config || !['host','username','password','from'].every(key => typeof config[key] === 'string' && config[key].trim()) ||
      ![465, 587].includes(config.port)) {
    console.error('邮箱服务配置不完整');
    return null;
  }
  const transport = require('nodemailer').createTransport({
    host: config.host, port: config.port, secure: config.port === 465, requireTLS: true,
    auth: { user: config.username, pass: config.password },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
  });
  return async ({ email, code, purpose }) => {
    try {
      const title = purpose === 'reset' ? '重置登录密码' : '验证绑定邮箱';
      await transport.sendMail({
        from: config.from, to: email, subject: '砚台泼墨 · ' + title,
        text: `你的${title}验证码是 ${code}，10 分钟内有效，仅限使用一次。若非本人操作，请忽略本邮件。`,
      });
    } catch {
      throw Error('验证码发送失败，请检查邮箱服务配置或稍后重试。');
    }
  };
}
module.exports = { accountMail };
