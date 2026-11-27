const form = document.querySelector('form');
const button = form.querySelector('[type="submit"]');
const feedback = form.querySelector('.feedback');
const notice = form.querySelector('.notice');
const send = form.querySelector('[data-send-code]');
const registration = form.querySelector('[data-register]');
const refresh = form.querySelector('[data-captcha-refresh]');
const captchaImage = refresh.querySelector('img');
const forgot = form.querySelector('[data-forgot]');
const back = form.querySelector('[data-back]');
const skip = form.querySelector('[data-skip]');
const { username, password, confirmation, email, code, captcha } = form.elements;
const enter = () => location.replace('/workspace.html?desktop=app');
let account, mode, busy = false, resendAt = 0, countdown, captchaId, challengeVersion = 0;

const labels = {
  login: ['登录工作区', '使用本机账号进入项目工作台。', '登录'],
  register: ['用户注册', '创建本机账号并验证邮箱。已有项目会继续保存在这个工作区。', '注册并登录'],
  bind: ['绑定验证邮箱', '验证后的邮箱可用于重设本机账号密码。', '验证并进入'],
  reset: ['重设登录密码', '填写已验证的邮箱，输入验证码及新密码。', '重设密码'],
};

function visible(input, show) {
  input.closest('label').hidden = !show;
  input.disabled = !show;
  input.required = show;
}

function tick() {
  clearTimeout(countdown);
  const seconds = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
  send.textContent = seconds ? `${seconds} 秒后重发` : '发送验证码';
  send.disabled = busy || seconds > 0 || !account?.mailReady || (mode === 'register' && account.configured);
  if (seconds) countdown = setTimeout(tick, 500);
}

function show(next) {
  mode = next;
  document.querySelector('.login-card').dataset.mode = mode;
  const [title, description, action] = labels[mode];
  document.querySelector('#heading').textContent = title;
  document.querySelector('#description').textContent = description;
  const verify = mode !== 'login';
  visible(username, ['login', 'register'].includes(mode));
  visible(password, mode !== 'bind');
  visible(confirmation, mode === 'register');
  visible(email, verify);
  visible(code, verify);
  visible(captcha, needsCaptcha());
  const passwordLabel = password.closest('label');
  passwordLabel.firstChild.textContent = mode === 'reset' ? '新密码' : '密码';
  if (mode === 'reset') code.closest('label').after(passwordLabel);
  else email.closest('label').before(passwordLabel);
  passwordLabel.after(confirmation.closest('label'));
  password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  password.minLength = mode === 'login' ? 0 : 8;
  password.value = '';
  confirmation.value = '';
  code.value = '';
  registration.hidden = mode !== 'login';
  forgot.hidden = mode !== 'login';
  back.hidden = !['reset','register'].includes(mode);
  skip.hidden = mode !== 'bind';
  feedback.textContent = '';
  notice.textContent = '';
  if (mode === 'login' && !account.configured) notice.textContent = '还没有本机账号，请先注册。';
  if (mode === 'register' && account.configured) notice.textContent = '本机已有账号，请返回登录或使用忘记密码。';
  else if (['register','reset'].includes(mode) && !account.mailReady) notice.textContent = '尚未配置邮件服务，请配置 SMTP 后重新打开 App。';
  button.textContent = action;
  captchaId = undefined;
  updateSubmit();
  tick();
  (mode === 'register' || mode === 'login' ? username : email).focus();
  void refreshCaptcha();
}

function needsCaptcha() {
  return ['login','register'].includes(mode);
}

function updateSubmit() {
  button.disabled = busy || (needsCaptcha() && !captchaId) ||
    (['register','reset'].includes(mode) && !account.mailReady) ||
    (mode === 'register' && account.configured);
}

async function refreshCaptcha() {
  const version = ++challengeVersion;
  if (!needsCaptcha()) return;
  captchaId = undefined;
  captcha.value = '';
  captchaImage.hidden = true;
  refresh.disabled = true;
  updateSubmit();
  try {
    const result = await request('/captcha', { purpose: mode });
    if (version !== challengeVersion) return;
    captchaId = result.id;
    captchaImage.src = result.image;
    captchaImage.hidden = false;
  } catch (error) {
    if (version === challengeVersion) feedback.textContent = error.message;
  } finally {
    if (version === challengeVersion) {
      refresh.disabled = false;
      updateSubmit();
    }
  }
}

async function request(endpoint, values) {
  const response = await fetch('/api/account' + endpoint, values === undefined ? undefined : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(values),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}

async function initialize() {
  try {
    account = await request('');
    if (account.authenticated) {
      if (new URLSearchParams(location.search).get('mode') === 'email' && account.mailReady && !account.emailBound) return show('bind');
      return enter();
    }
    show('login');
  } catch (error) {
    feedback.textContent = error.message;
  }
}
registration.onclick = () => { if (!busy) show('register'); };
refresh.onclick = () => { if (!busy) void refreshCaptcha(); };
forgot.onclick = () => {
  if (busy) return;
  show('reset');
};
back.onclick = () => { if (!busy) show('login'); };
skip.onclick = () => { if (!busy) enter(); };
send.onclick = async () => {
  if (busy || !email.reportValidity()) return;
  busy = true;
  button.disabled = true;
  tick();
  feedback.textContent = '';
  notice.textContent = '';
  try {
    await request('/code', { purpose: mode === 'register' ? 'setup' : mode, email: email.value });
    notice.textContent = mode === 'reset' ? '如果该邮箱已绑定，验证码将发送到邮箱。' : '验证码已发送，10 分钟内有效。';
    code.focus();
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    resendAt = Date.now() + 60000;
    busy = false;
    updateSubmit();
    tick();
  }
};
form.onsubmit = async event => {
  event.preventDefault();
  if (button.disabled || busy) return;
  busy = true;
  button.disabled = true;
  tick();
  feedback.textContent = '';
  try {
    const values = Object.fromEntries(new FormData(form));
    if (mode === 'register' && values.password !== values.confirmation) {
      throw Error('两次输入的密码不一致');
    }
    if (needsCaptcha()) values.captchaId = captchaId;
    if (mode === 'reset') {
      await request('/reset', values);
      show('login');
      notice.textContent = '密码已重设，请使用新密码登录。';
    } else if (mode === 'bind') {
      await request('/bind', values);
      enter();
    } else {
      await request(mode === 'register' ? '/register' : '/login', values);
      account = await request('');
      if (account.mailReady && !account.emailBound) show('bind');
      else enter();
    }
  } catch (error) {
    feedback.textContent = error.message;
    if (needsCaptcha()) await refreshCaptcha();
    (needsCaptcha() ? captcha : code.disabled ? password : code).focus();
  } finally {
    busy = false;
    updateSubmit();
    tick();
  }
};
initialize();
