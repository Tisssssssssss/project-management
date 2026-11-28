(() => {
  let generation = 0;
  const rowsForToday = () => window.YantaiWorkPlan.plan(data, today());
  const panelRows = () => rowsForToday().filter(row =>
    row.kind !== 'existing' || row.date <= YantaiWorkPlan.plusDay(today()));
  const context = row => ({ stage: row.stage, result: row.result, projectId: row.pid });
  const attrs = row => esc(row.key || row.taskId);

  function panel() {
    const rows = panelRows();
    if (!rows.length) return '';
    const horizon = YantaiWorkPlan.plusDay(today());
    const soon = rows.filter(row => row.date <= horizon);
    const later = rows.filter(row => row.date > horizon);
    const renderRow = row => `<article class="daily-task daily-plan-row" data-plan-row="${attrs(row)}">
        <div class="daily-task-main">
          <span class="daily-status action" aria-hidden="true">${workspaceIcon('calendar')}</span>
          <div class="daily-task-copy">
            <h3 data-plan-title>${esc(row.title || row.options[0])}</h3>
            <p class="daily-plan-meta"><span>${esc(getp(row.pid).name)}</span>
              <time datetime="${esc(row.date)}" class="${row.date < today() ? 'overdue' : ''}">${esc(row.date)}</time>
              <span data-plan-reason>${esc(row.reason)}</span>
            </p>
          </div>
        </div>
        <div class="daily-task-actions daily-plan-actions">${row.taskId
          ? '<button type="button" class="primary quiet" data-plan="task">查看待办</button>'
          : '<button type="button" class="primary quiet" data-plan="accept">确认待办</button><button type="button" data-plan="delay">推迟</button><button type="button" data-plan="skip">跳过</button>'}
        </div>
      </article>`;
    return `<section id="daily-work-plan" class="panel daily-list daily-plan" aria-labelledby="daily-plan-heading">
      <header class="daily-list-head daily-plan-head"><h2 id="daily-plan-heading">明日计划</h2><span class="muted small">${soon.length} 项</span></header>
      ${soon.map(renderRow).join('')}
      ${later.length ? `<div class="daily-list-head daily-plan-head"><h2>后续待确认</h2><span class="muted small">${later.length} 项</span></div>${later.map(renderRow).join('')}` : ''}
    </section>`;
  }

  function replaceDecision(row, entry) {
    const decisions = data.workPlanDecisions ??= {};
    decisions[row.key] = { ...entry, stage: row.stage, result: row.result, recordedAt: new Date().toISOString() };
  }

  function verifyRow(key) {
    const row = rowsForToday().find(item => item.key === key);
    if (!row) throw Error('项目计划已有变化，请关闭后重新打开');
    return row;
  }

  function resolveSuggestion(row, rankings, preferences) {
    const memory = preferences.get(row.key);
    const ranked = rankings.get(row.key);
    const action = row.options.includes(ranked) ? ranked : row.options[0];
    return { title: memory?.action || action, actionId: memory?.action ? undefined : action,
      source: memory?.action ? (memory.source === 'project' ? '项目记忆' : '通用偏好')
        : ranked && ranked !== row.options[0] ? '根据你的历史选择' : row.reason };
  }

  function openAccept(key, suggestion) {
    const initial = verifyRow(key);
    let taskId, changed;
    modal('确认计划待办', `<p class="field full read-project-context">${esc(suggestion.source)}</p>` +
      field('待办内容 *', 'title', 'text', suggestion.title, true) +
      field('截止日期', 'date', 'date', initial.date, true) +
      select('处理状态', 'state', [['action','待我处理'],['customer','等待客户'],['internal','等待内部']]),
    values => {
      const row = verifyRow(key);
      const title = values.title.trim();
      if (!title || !values.date) throw Error('请填写待办和截止日期');
      taskId = id();
      changed = title !== suggestion.title && title.length <= 140;
      data.tasks.push({ id: taskId, pid: row.pid, title, date: values.date, state: values.state,
        done: false, owner: getp(row.pid).owner || '我', sourceEvent: row.sourceEvent, createdDate: today() });
      replaceDecision(row, { kind: 'accept', taskId, actionId: suggestion.actionId, accepted: !changed });
      const previous = data.nextSuggestions?.find(item => item.id === row.suggestionId);
      if (previous) previous.status = 'confirmed';
    }, { drawer: true, recordForm: 'plan', async onSaved() {
      if (!changed) return;
      const result = await window.yantaiFiles?.memoryLearnPlan?.({ key, taskId });
      if (result && !result.ok) toast('待办已保存，本机记忆暂未更新');
    } });
    document.querySelector('.dialog [name="state"]').value = ['customer', 'internal'].includes(initial.result) ? initial.result : 'action';
  }

  function openDelay(key) {
    const row = verifyRow(key);
    const next = YantaiWorkPlan.plusDay(row.date > today() ? row.date : today());
    modal('推迟计划', field('新的提醒日期', 'date', 'date', next, true), values => {
      const current = verifyRow(key);
      if (!values.date || values.date <= current.date || values.date <= today()) throw Error('请选择更晚的日期');
      replaceDecision(current, { kind: 'delay', until: values.date });
    }, { drawer: true, recordForm: 'plan' });
  }

  function bind() {
    const token = ++generation;
    const host = document.querySelector('#daily-work-plan');
    if (!host) return;
    const rows = panelRows();
    const recommendations = rows.filter(row => row.key);
    const rankings = new Map();
    const preferences = new Map();
    host.onclick = event => {
      const target = event.target.closest('[data-plan]');
      const key = target?.closest('[data-plan-row]')?.dataset.planRow;
      const row = rows.find(item => (item.key || item.taskId) === key);
      if (!row) return;
      try {
        const action = target.dataset.plan;
        if (action === 'task') return window.YantaiToday.open(row.taskId);
        if (action === 'delay') return openDelay(key);
        const suggestion = resolveSuggestion(row, rankings, preferences);
        if (action === 'accept') return openAccept(key, suggestion);
        target.disabled = true;
        window.YantaiImportWorkspace.commit(window.YantaiImportWorkspace.revision(), () => {
          const current = verifyRow(key);
          replaceDecision(current, { kind: 'skip', actionId: suggestion.actionId, accepted: false });
          const previous = data.nextSuggestions?.find(item => item.id === current.suggestionId);
          if (previous) previous.status = 'dismissed';
        }).then(render, error => { target.disabled = false; toast(error.message); });
      } catch (error) { toast(error.message); }
    };
    if (!recommendations.length) return;
    const batch = recommendations.slice(0, 200);
    const files = window.yantaiFiles;
    Promise.allSettled([files?.rankWorkPlan?.(), files?.memoryReadMany?.(batch.map(context))])
      .then(([scores, memory]) => {
        if (token !== generation || !host.isConnected) return;
        for (const row of scores.value?.value || []) rankings.set(row.key, row.action);
        (memory.value?.value || []).forEach((entry, index) => preferences.set(batch[index].key, entry));
        const byKey = new Map(batch.map(row => [row.key, row]));
        for (const element of host.querySelectorAll('[data-plan-row]')) {
          const row = byKey.get(element.dataset.planRow);
          if (!row) continue;
          const suggestion = resolveSuggestion(row, rankings, preferences);
          element.querySelector('[data-plan-title]').textContent = suggestion.title;
          element.querySelector('[data-plan-reason]').textContent = suggestion.source;
        }
      });
  }

  window.YantaiPlanUI = { panel, bind };
})();
