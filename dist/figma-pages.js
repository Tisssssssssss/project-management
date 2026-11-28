(function () {
  const renderWorkspace = render;
  let libraryScope = 'all';
  const libraryFilters = [['all', '全部资料'], ['active', '项目文件'], ['starred', '我的收藏']];
  const chevron = workspaceIcon('right');

  function actionButton(label, handler, primary = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (primary) button.className = 'primary';
    button.onclick = handler;
    return button;
  }

  function openFiles(project) {
    selected = project.id;
    page = '项目台账';
    tab = '资料档案';
    render();
  }

  function confirmFileRemoval(project, file) {
    modal('删除资料记录', `<div class="field full">
      <strong>${esc(file.name)}</strong>
      <p>删除后可在「${esc(project.name)} → 资料档案 → 已删除的文件记录」恢复。原文件仍保存在本机。</p>
    </div>`, () => window.YunchengV3.setFileDeleted(getp(project.id), file, true));
    const dialog = document.querySelector('.dialog');
    dialog.querySelector('.eyebrow')?.remove();
    dialog.querySelector('.draft-status').textContent = '';
    dialog.querySelector('[type="submit"]').textContent = '确认删除';
    dialog.querySelector('.cancel').focus();
  }

  function library(content) {
    const scroll = content.querySelector('.workspace-scroll');
    const heading = content.querySelector('.heading');
    if (!scroll || !heading) return;
    const panel = document.createElement('section');
    panel.className = 'panel figma-record-panel figma-library-panel';
    const toolbar = document.createElement('div');
    toolbar.className = 'figma-record-tabs';
    for (const [key, name] of libraryFilters) {
      const button = actionButton(name, () => { libraryScope = key; render(); });
      if (key === 'active') button.title = '在跟项目的文件';
      if (key === 'starred') button.title = '已关注项目的文件';
      button.setAttribute('aria-pressed', String(libraryScope === key));
      toolbar.append(button);
    }
    const records = document.createElement('div');
    records.className = 'figma-library-list';
    panel.append(toolbar, records);
    const projects = data.projects.filter(p =>
      libraryScope === 'all' || (!p.archived && (libraryScope === 'active' || p.starred))
    );
    for (const project of projects) {
      for (const file of (project.files || []).filter(f => !f.deletedAt)) {
        const row = actionButton('', () => openFiles(project));
        row.className = 'figma-record-row';
        row.innerHTML = `<span><strong>${esc(file.name)}</strong><small>${esc(project.name)} · ${Math.ceil(file.size / 1024)} KB</small></span><span class="figma-row-meta">${project.stage ? badge(project.stage) : '<span></span>'}${chevron}</span>`;
        const entry = document.createElement('div');
        entry.className = 'figma-library-entry';
        const remove = actionButton('删除', () => confirmFileRemoval(project, file));
        remove.className = 'figma-library-action';
        remove.setAttribute('aria-label', '删除 ' + file.name);
        entry.append(row, remove);
        records.append(entry);
      }
    }
    if (!records.children.length) records.insertAdjacentHTML('beforeend', '<p class="empty">此范围暂无资料</p>');
    heading.querySelector('h1')?.replaceChildren('资料库');
    const headingActions = heading.querySelector('.actions');
    const exportButton = headingActions?.querySelector('[data-action="export"]');
    const actions = document.createElement('div');
    actions.className = 'figma-library-actions';
    if (exportButton) {
      exportButton.textContent = '导出工作区 JSON';
      exportButton.classList.add('figma-library-action');
      actions.append(exportButton);
    }
    if (window.yantaiFiles?.pickImport && window.YantaiOfficeImport) {
      const importButton = actionButton('导入 Excel / Word', window.YantaiOfficeImport.open);
      importButton.classList.add('figma-library-action', 'figma-library-import');
      actions.append(importButton);
    }
    if (actions.childElementCount) toolbar.append(actions);
    headingActions?.remove();
    scroll.replaceChildren(panel);
  }

  function applyNavigation() {
    const icons = {
      '工作台': 'M2 13V8m6 5V3m6 10V6',
      '项目台账': 'M2 4h12v9H2z M2 7h12',
      '待办与风险': 'M2.5 4h11M2.5 8h11M2.5 12h8',
      '资料知识库': 'M2.5 5h11v8h-11z M2.5 5l2-2h3l2 2',
      '设置': 'M2 4h12M2 8h12M2 12h12 M5 2v4M10 6v4M6 10v4'
    };
    for (const button of document.querySelectorAll('.unified-sidebar [data-dest]')) {
      const icon = button.querySelector('.shell-symbol');
      const path = icons[button.dataset.dest];
      if (icon && path && !icon.querySelector('svg')) {
        icon.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
      }
    }
  }

  function settings(content) {
    const panel = content.querySelector('.settings-v3');
    const actions = panel?.querySelector('.backup-actions');
    if (!actions) return;
    const [backup, restore, excel] = actions.querySelectorAll('button');
    if (!backup || !restore || !excel) return;
    panel.classList.add('figma-settings-panel');
    panel.querySelector(':scope > p.muted')?.remove();
    const connection = panel.querySelector('.storage-status');
    const groups = document.createElement('div');
    groups.className = 'figma-settings-groups';
    function addGroup(label, buttons) {
      const section = document.createElement('section');
      const title = document.createElement('h2');
      title.textContent = label;
      const list = document.createElement('div');
      list.className = 'figma-settings-rows';
      for (const [button, name, description, run] of buttons) {
        button.type = 'button';
        button.className = 'figma-record-row';
        button.innerHTML = `<span><strong>${name}</strong><small>${description}</small></span><span class="figma-settings-arrow" aria-hidden="true">${chevron}</span>`;
        button.onclick = run;
        list.append(button);
      }
      section.append(title, list);
      groups.append(section);
    }
    const runBackup = async operation => {
      if (!window.yantaiFiles?.backupAction) return action(operation);
      try {
        const result = await yantaiFiles.backupAction(operation);
        if (!result.ok) throw Error(result.error);
      } catch (error) {
        toast('操作失败：' + error.message);
      }
    };
    addGroup('数据与备份', [
      [backup, '导出完整备份', '保存工作区，可选包含附件原件', () => runBackup('backup')],
      [restore, '从备份恢复', '支持完整备份文件夹或旧版 JSON', () => runBackup('restore')],
      [excel, '导出全部项目 Excel', '包含已归档项目', () => window.YunchengExcel.exportExcel(true)],
    ]);
    if (window.yantaiFiles?.reminderSettings && window.YantaiPreferences) {
      addGroup('提醒与账号', [
        [actionButton('系统通知'), '系统通知', '设置到期待办的提醒时间', window.YantaiPreferences.reminders],
        [actionButton('本机记忆'), '本机记忆', '查看、暂停或清除自动跟进记忆', window.YantaiPreferences.memory],
        [actionButton('邮箱发信服务'), '邮箱发信服务', '配置 SMTP，用于发送验证码', window.YantaiPreferences.mail],
        [actionButton('验证邮箱'), '验证邮箱', '绑定用于重设密码的邮箱', window.YantaiPreferences.verifyEmail],
        ...(window.yantaiFiles?.sessionResumeState ? [
          [actionButton('登录设置'), '登录设置', '管理本次开机内的登录状态', window.YantaiPreferences.loginSession],
        ] : []),
        [actionButton('退出登录'), '退出登录', '锁定当前工作区', () => window.yantaiFiles.lockWorkspace()],
      ]);
    }
    panel.querySelector(':scope > h2')?.remove();
    actions.replaceWith(groups);
    if (connection) {
      connection.classList.add('figma-settings-status');
      groups.before(connection);
    }
    const headerAction = actionButton('导出备份', () => backup.click(), true);
    headerAction.classList.add('settings-export');
    headerAction.insertAdjacentHTML('afterbegin', workspaceIcon('download'));
    content.querySelector('.heading')?.append(headerAction);
    const history = panel.querySelector('.stage-trail');
    if (history) {
      const details = document.createElement('details');
      details.className = 'figma-audit';
      const summary = document.createElement('summary');
      summary.textContent = '查看变更记录';
      history.before(details);
      details.append(summary, history);
      history.querySelector('h2')?.remove();
      panel.querySelector(':scope > p.small.muted')?.remove();
    }
  }

  function foldControls(host, title, controls, variant = '') {
    const items = controls.filter(Boolean);
    if (!host || !items.length) return;
    const details = document.createElement('details');
    details.className = 'figma-secondary';
    if (variant) details.classList.add(variant);
    const summary = document.createElement('summary');
    summary.setAttribute('aria-label', title);
    summary.title = title;
    summary.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3" cy="8" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="13" cy="8" r="1.2"/></svg>';
    const body = document.createElement('div');
    body.className = 'figma-secondary-body';
    body.append(...items);
    details.append(summary, body);
    host.append(details);
    details.onkeydown = event => {
      if (event.key === 'Escape' && details.open) {
        details.open = false;
        summary.focus();
      }
    };
  }

  render = function () {
    renderWorkspace();
    applyNavigation();
    const content = document.querySelector('.unified-content');
    if (!content || selected) return;
    if (page === '工作台') {
      content.querySelector('.v4-heading h1')?.replaceChildren('数据总览');
      const metrics = content.querySelector('.v4-metrics');
      const chart = content.querySelector('.v4-chart-grid');
      if (!metrics || !chart) return;
      const panel = document.createElement('div');
      panel.className = 'figma-overview-panel';
      metrics.before(panel);
      panel.append(metrics);
      const toolbar = content.querySelector('.opp-toolbar');
      foldControls(content.querySelector('.v4-heading'), '统计选项', [
        content.querySelector('.v4-time-controls'),
        content.querySelector('.shell-overview-actions'),
        toolbar
      ]);
      for (const graph of chart.querySelectorAll('.v4-chart-panel')) {
        foldControls(graph.querySelector('.v4-panel-top'), '图表选项', [
          graph.querySelector('.v4-panel-top > .v4-segment'),
          graph.querySelector('.opp-measure'),
          graph.querySelector('.v4-chart-bottom'),
          graph.querySelector('.v4-distribution-foot')
        ]);
      }
      panel.append(chart);
    } else if (page === '待办与风险') {
      content.classList.add('figma-today');
      const list = content.querySelector('.daily-grid .daily-list');
      foldControls(list?.querySelector('.daily-list-head'), '待办范围', [
        list?.querySelector('.daily-list-filters')
      ], 'daily-scope-popover');
      for (const row of list?.querySelectorAll('.daily-task') || []) {
        foldControls(row, '待办操作', [row.querySelector('.daily-task-actions')]);
      }
    } else if (page === '资料知识库') {
      library(content);
    } else if (page === '设置') {
      settings(content);
    }
  };
  render();
})();
