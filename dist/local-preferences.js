(() => {
  async function call(action) {
    const response = await action;
    if (!response.ok) throw Error(response.error);
    return response.value;
  }
  async function reminders() {
    try {
      const settings = await call(yantaiFiles.reminderSettings());
      modal('系统通知', `<div class="field full"><p>${settings.supported ? 'App 在后台运行时会检查到期待办。系统通知权限可在系统设置中调整。' : '当前系统不支持桌面通知，仍可在今日工作查看待办。'}</p>
        <label><input type="checkbox" name="enabled" ${settings.enabled ? 'checked' : ''}> 启用系统通知</label></div>` +
        field('每日到期提醒时间', 'time', 'time', settings.time), () => {}, { readonly: true });
      const form = document.querySelector('.dialog form');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'primary';
      button.textContent = '保存设置';
      form.querySelector('.formfoot').append(button);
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
      modal('本机记忆 · Mem0', `<div class="field full">
        <p>${state.installed ? '只保存你主动填写的通用跟进偏好。' : '本机 Mem0 环境尚未安装。待办仍可使用阶段规则。'}</p>
        ${state.installed ? `<label><input type="checkbox" data-memory-enabled ${state.enabled ? 'checked' : ''}> 使用本机记忆</label>` : ''}
        ${rows.map(row => `<div class="today-suggestion"><span>${esc(row.stage)} · ${esc(resultOptions.find(([key]) => key === row.result)?.[1] || '')} · ${esc(row.action)}</span><button type="button" data-memory-remove="${esc(row.id)}">删除</button></div>`).join('')}
        </div>` + (state.installed && state.enabled
          ? select('项目阶段','stage',stages.filter(stage => stage !== '历史未知')) + select('进展结果','result',resultOptions) +
            field('通用跟进动作', 'action', 'text', '', true) : ''), () => {}, { readonly: true, drawer: true });
      const form = document.querySelector('.dialog form');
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
      if (state.installed && state.enabled) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'primary';
        button.textContent = '保存跟进偏好';
        form.querySelector('.formfoot').append(button);
        button.onclick = () => run(yantaiFiles.memoryWrite(Object.fromEntries(new FormData(form))));
      }
    } catch (error) { toast(error.message); }
  }
  window.YantaiPreferences = { reminders, memory };
})();
