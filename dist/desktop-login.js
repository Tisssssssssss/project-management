const form = document.querySelector('form');
const button = form.querySelector('button');
const feedback = form.querySelector('.feedback');
const enter = () => location.replace('/workspace.html?desktop=app');
async function initialize() {
  try {
    const response = await fetch('/api/account');
    if (!response.ok) throw Error('无法连接本机账号服务');
    const { configured, authenticated } = await response.json();
    if (authenticated) return enter();
    if (!configured) {
      document.querySelector('#heading').textContent = '设置本机账号';
      document.querySelector('#description').textContent = '设置账号和至少 8 位的密码。已有项目会继续保存在这个工作区。';
      form.elements.password.autocomplete = 'new-password';
      form.elements.password.minLength = 8;
      button.textContent = '创建并登录';
    }
    button.disabled = false;
  } catch (error) {
    feedback.textContent = error.message;
  }
}
form.onsubmit = async event => {
  event.preventDefault();
  if (button.disabled) return;
  button.disabled = true;
  feedback.textContent = '';
  try {
    const response = await fetch('/api/account/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error);
    enter();
  } catch (error) {
    feedback.textContent = error.message;
    form.elements.password.focus();
    button.disabled = false;
  }
};
initialize();
