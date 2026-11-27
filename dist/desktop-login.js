const form = document.querySelector('form');
const button = form.querySelector('[type="submit"]');
const feedback = form.querySelector('.feedback');
const notice = form.querySelector('.notice');
const send = form.querySelector('[data-send-code]');
const forgot = form.querySelector('[data-forgot]');
const back = form.querySelector('[data-back]');
const skip = form.querySelector('[data-skip]');
const { username, password, email, code } = form.elements;
const enter = () => location.replace('/workspace.html?desktop=app');
let account, mode, busy = false, resendAt = 0, countdown;

const labels = {
  login: ['登录工作区', '使用本机账号进入项目工作台。', '登录'],
  setup: ['设置本机账号', '设置账号和至少 8 位的密码。已有项目会继续保存在这个工作区。', '创建并登录'],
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
  send.disabled = busy || seconds > 0 || !account?.mailReady;
  if (seconds) countdown = setTimeout(tick, 500);
}

function show(next) {
  mode = next;
  const [title, description, action] = labels[mode];
  document.querySelector('#heading').textContent = title;
  document.querySelector('#description').textContent = description;
  const verify = mode !== 'login' && (mode !== 'setup' || account.mailReady);
  visible(username, ['login', 'setup'].includes(mode));
  visible(password, mode !== 'bind');
  visible(email, verify);
  visible(code, verify);
  const passwordLabel = password.closest('label');
  passwordLabel.firstChild.textContent = mode === 'reset' ? '新密码' : '密码';
  if (mode === 'reset') code.closest('label').after(passwordLabel);
  else email.closest('label').before(passwordLabel);
  password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  password.minLength = mode === 'login' ? 0 : 8;
  password.value = '';
  code.value = '';
  forgot.hidden = mode !== 'login';
  back.hidden = mode !== 'reset';
  skip.hidden = mode !== 'bind';
  feedback.textContent = '';
  notice.textContent = mode === 'setup' && !account.mailReady ? '尚未配置邮件服务，可先创建本机账号，之后再绑定邮箱。' : '';
  button.textContent = action;
  if (mode === 'reset' && !account.mailReady) notice.textContent = '本机尚未配置邮件服务，配置后可通过已验证的邮箱重设密码。';
  button.disabled = mode === 'reset' && !account.mailReady;
  tick();
  (verify ? email : username).focus();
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
    show(account.configured ? 'login' : 'setup');
  } catch (error) {
    feedback.textContent = error.message;
  }
}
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
    await request('/code', { purpose: mode, email: email.value });
    notice.textContent = mode === 'reset' ? '如果该邮箱已绑定，验证码将发送到邮箱。' : '验证码已发送，10 分钟内有效。';
    code.focus();
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    resendAt = Date.now() + 60000;
    busy = false;
    button.disabled = false;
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
    if (mode === 'reset') {
      await request('/reset', values);
      show('login');
      notice.textContent = '密码已重设，请使用新密码登录。';
    } else if (mode === 'bind') {
      await request('/bind', values);
      enter();
    } else {
      await request('/login', values);
      account = await request('');
      if (account.mailReady && !account.emailBound) show('bind');
      else enter();
    }
  } catch (error) {
    feedback.textContent = error.message;
    (code.disabled ? password : code).focus();
  } finally {
    busy = false;
    button.disabled = false;
    tick();
  }
};
initialize();
