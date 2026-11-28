(() => {
  async function call(action) {
    const response = await action;
    if (!response.ok) throw Error(response.error);
    return response.value;
  }
  function settingsDrawer(title, fields) {
    modal(title, fields, () => {}, { readonly: true, drawer: true, recordForm: 'settings' });
    const dialog = document.querySelector('.dialog');
    dialog.querySelector('.eyebrow')?.remove();
    const form = dialog.querySelector('form');
    form.querySelector('.draft-status').textContent = '';
    return form;
  }
  function addPrimary(form, title) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'primary';
    button.textContent = title;
    form.querySelector('.formfoot').append(button);
    return button;
  }
  async function reminders() {
    try {
      const settings = await call(yantaiFiles.reminderSettings());
      const form = settingsDrawer('系统通知', `<div class="field full"><p>${settings.supported ? 'App 在后台运行时会检查到期待办和需要确认的明日计划。系统通知权限可在系统设置中调整。' : '当前系统不支持桌面通知，仍可在今日工作查看待办。'}</p>
        <label class="settings-check"><input type="checkbox" name="enabled" ${settings.enabled ? 'checked' : ''}> 启用系统通知</label></div>` +
        field('每日工作提醒时间', 'time', 'time', settings.time));
      const button = addPrimary(form, '保存设置');
      button.onclick = async () => {
        button.disabled = true;
        try {
          await call(yantaiFiles.saveReminderSettings({ enabled: form.elements.enabled.checked, time: form.elements.time.value }));
          form.querySelector('.cancel').click();
          toast('系统通知设置已保存');
        } catch (error) {
          form.querySelector('.formerror').textContent = error.message;
        } finally { button.disabled = false; }
      };
    } catch (error) { toast(error.message); }
  }
  async function memory() {
    try {
      const state = await call(yantaiFiles.memoryState());
      const rows = state.installed ? await call(yantaiFiles.memoryList()) : [];
      const resultOptions = window.YantaiNext.results.filter(([key]) => key !== 'none');
      const form = settingsDrawer('本机记忆 · Mem0', `<div class="field full">
        <p>${state.installed ? '修改建议并确认待办后，会记住该项目的跟进动作。通用偏好可选填。' : '本机 Mem0 环境尚未安装。待办仍可使用阶段规则。'}</p>
        ${state.installed ? `<label class="settings-check"><input type="checkbox" data-memory-enabled ${state.enabled ? 'checked' : ''}> 使用本机记忆</label>` : ''}
        ${rows.map(row => `<div class="today-suggestion"><span>${esc(row.projectId ? getp(row.projectId)?.name || '原项目' : '通用偏好')} · ${esc(row.stage)} · ${esc(resultOptions.find(([key]) => key === row.result)?.[1] || '')} · ${esc(row.action)}</span><button type="button" data-memory-remove="${esc(row.id)}">删除</button></div>`).join('')}
        </div>` + (state.installed && state.enabled
          ? select('项目阶段','stage',stages.filter(stage => stage !== '历史未知')) + select('进展结果','result',resultOptions) +
            field('通用跟进动作', 'action', 'text', '', true) : ''));
      const run = async operation => {
        try {
          await call(operation);
          if (!form.isConnected) return;
          form.querySelector('.cancel').click();
          await memory();
        } catch (error) { form.querySelector('.formerror').textContent = error.message; }
      };
      form.querySelector('[data-memory-enabled]')?.addEventListener('change', event => run(yantaiFiles.memoryEnable(event.target.checked)));
      form.querySelectorAll('[data-memory-remove]').forEach(button => {
        button.onclick = () => run(yantaiFiles.memoryDelete(button.dataset.memoryRemove));
      });
      if (rows.length) {
        const clear = document.createElement('button');
        clear.type = 'button';
        clear.textContent = '清除全部记忆';
        form.querySelector('.formfoot').append(clear);
        clear.onclick = () => {
          if (clear.dataset.confirm === 'yes') {
            clear.disabled = true;
            void run(yantaiFiles.memoryClear()).finally(() => { clear.disabled = false; });
          } else {
            clear.dataset.confirm = 'yes';
            clear.textContent = '确认清除全部';
          }
        };
      }
      if (state.installed && state.enabled) {
        const button = addPrimary(form, '保存跟进偏好');
        button.onclick = () => run(yantaiFiles.memoryWrite(Object.fromEntries(new FormData(form))));
      }
    } catch (error) { toast(error.message); }
  }
  async function mail() {
    try {
      const config = await call(yantaiFiles.mailSettings());
      const form = settingsDrawer('邮箱发信服务', '<div class="field full"><p>已预填 QQ 邮箱参数。请填写完整的发件 QQ 邮箱地址和 SMTP 授权码。授权码会由系统加密保存。</p></div>' +
        field('SMTP 服务器', 'host', 'text', config.host || 'smtp.qq.com') +
        select('端口', 'port', [['465','465 · TLS'],['587','587 · STARTTLS']]) +
        field('SMTP 用户名', 'username', 'text', config.username || '') +
        field('应用密码或授权码', 'password', 'password') +
        field('发件邮箱', 'from', 'email', config.from || config.username || ''));
      form.elements.port.value = String(config.port || 465);
      form.querySelector('.draft-status').textContent = '';
      const button = addPrimary(form, '验证并保存');
      button.onclick = async () => {
        button.disabled = true;
        form.querySelector('.formerror').textContent = '';
        try {
          const values = Object.fromEntries(new FormData(form));
          values.from ||= values.username;
          await call(yantaiFiles.saveMailSettings({ ...values, port: Number(values.port) }));
          form.querySelector('.cancel').click();
          toast('邮件服务已配置，可发送验证码');
        } catch (error) { form.querySelector('.formerror').textContent = error.message; }
        finally { button.disabled = false; }
      };
    } catch (error) { toast(error.message); }
  }

  async function accountRequest(action = '', payload) {
    const response = await fetch('/api/account' + action, payload ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    } : undefined);
    const result = await response.json();
    if (!response.ok) throw Error(result.error || '账号操作失败');
    return result;
  }

  async function verifyEmail() {
    try {
      const account = await accountRequest();
      if (!account.authenticated) throw Error('请先登录');
      if (account.emailBound) {
        settingsDrawer('验证邮箱', '<p class="field full">当前账号已绑定验证邮箱，可用于重设密码。</p>');
        return;
      }
      if (!account.mailReady) {
        const form = settingsDrawer('验证邮箱', '<p class="field full">配置发信服务后即可发送验证码。</p>');
        addPrimary(form, '配置发信服务').onclick = () => {
          form.querySelector('.cancel').click();
          void mail();
        };
        return;
      }
      const form = settingsDrawer('验证邮箱', '<p class="field full">绑定后的邮箱可用于重设本机账号密码。</p>' +
        field('邮箱', 'email', 'email', '', true) +
        '<label class="field">邮箱验证码<span class="settings-verification"><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required><button type="button" data-send-email>发送验证码</button></span></label>');
      const email = form.elements.email;
      const send = form.querySelector('[data-send-email]');
      const save = addPrimary(form, '验证并绑定');
      const feedback = form.querySelector('.formerror');
      const notice = form.querySelector('.draft-status');
      notice.setAttribute('role', 'status');
      let busy = false;
      let resendAt = 0;
      const update = () => {
        if (!form.isConnected) return;
        const seconds = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
        send.disabled = busy || seconds > 0 || !email.validity.valid;
        send.textContent = seconds ? seconds + ' 秒后重发' : '发送验证码';
        save.disabled = busy || !form.checkValidity();
      };
      const run = async action => {
        busy = true;
        feedback.textContent = '';
        update();
        try { await action(); }
        catch (error) { feedback.textContent = error.message; }
        finally { busy = false; update(); }
      };
      form.addEventListener('input', update);
      send.onclick = () => run(async () => {
        await accountRequest('/code', { purpose: 'bind', email: email.value });
        resendAt = Date.now() + 60000;
        notice.textContent = '验证码已发送';
        const timer = setInterval(() => {
          if (!form.isConnected || Date.now() >= resendAt) clearInterval(timer);
          update();
        }, 1000);
      });
      save.onclick = () => run(async () => {
        if (!form.reportValidity()) return;
        await accountRequest('/bind', { email: email.value, code: form.elements.code.value });
        if (!form.isConnected) return;
        form.querySelector('.cancel').click();
        toast('邮箱已验证并绑定');
      });
      update();
    } catch (error) { toast(error.message); }
  }

  async function loginSession() {
    try {
      const state = await call(yantaiFiles.sessionResumeState());
      const form = settingsDrawer('登录设置', `<div class="field full">
        <p>${state.available ? '正常退出 App 后，仍可在本次系统登录期间直接打开工作区。关机、重启或主动退出登录后需要重新验证。' : '当前系统会话无法恢复登录，重新打开 App 时需要验证。'}</p>
        <label class="settings-check"><input type="checkbox" name="resume" ${state.enabled && state.available ? 'checked' : ''} ${state.available ? '' : 'disabled'}> 本次开机内保持登录</label>
      </div>`);
      if (!state.available) return;
      const save = addPrimary(form, '保存设置');
      save.onclick = async () => {
        save.disabled = true;
        try {
          await call(yantaiFiles.setSessionResume(form.elements.resume.checked));
          form.querySelector('.cancel').click();
          toast('登录设置已保存');
        } catch (error) { form.querySelector('.formerror').textContent = error.message; }
        finally { save.disabled = false; }
      };
    } catch (error) { toast(error.message); }
  }

  window.YantaiPreferences = { reminders, memory, mail, verifyEmail, loginSession };
})();
