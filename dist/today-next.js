(() => {
  const results = [
    ['', '按项目阶段建议'],
    ['customer', '已发出，等待客户反馈'],
    ['internal', '需要内部协同'],
    ['action', '我有下一步要做'],
    ['none', '本次无需跟进'],
  ];
  const defaults = {
    需求调研: '核对客户需求和缺失资料',
    方案交流: '跟进客户对方案的反馈',
    报价商务: '确认报价反馈和商务节点',
    招投标: '核对招投标截止时间和准备项',
    已签约: '确认交付负责人和启动日期',
    交付实施: '核对交付进度和下一个里程碑',
    运维服务: '核对遗留事项和下一次巡检',
  };
  const specific = { customer: '跟进客户反馈', internal: '确认内部处理进度', action: '确认并推进下一步行动' };
  const normalize = value => String(value).trim().normalize('NFKC').toLowerCase();
  const pending = () => (data.nextSuggestions || []).filter(item =>
    item.status === 'pending' && getp(item.pid) && !getp(item.pid).archived);
  function afterProgress(project, event, { result, next, due }) {
    if (project.archived) return;
    const records = project.events || [];
    if (records.some(other => other.id !== event.id && other.date > event.date)) return;
    const items = data.nextSuggestions ??= [];
    for (const prior of items.filter(item => item.pid === project.id && item.status === 'pending')) prior.status = 'superseded';
    if (next || result === 'none' || event.type === '暂停') return;
    const title = specific[result] || defaults[event.type] || '确认下一步跟进方式';
    if (data.tasks.some(task => task.pid === project.id && !task.done && normalize(task.title) === normalize(title))) return;
    const day = new Date(today() + 'T12:00:00');
    day.setDate(day.getDate() + 3);
    items.push({
      id: id(), pid: project.id, sourceEvent: event.id, stage: event.type, result,
      title, date: due || localDate(day), state: ['customer', 'internal'].includes(result) ? result : 'action', status: 'pending',
    });
  }
  function panel() {
    const items = pending();
    if (!items.length) return '';
    return `<section class="panel today-suggestions"><div class="panelhead"><h2>待确认的下一步</h2><span>${items.length} 项</span></div>
      ${items.map(item => {
        const project = getp(item.pid);
        const source = project.events.find(event => event.id === item.sourceEvent);
        return `<div class="today-suggestion"><div><strong data-next-title="${esc(item.id)}">${esc(item.title)}</strong><small>${esc(project.name)} · 建议 ${esc(item.date)}</small></div>
          <div class="today-suggestion-actions"><button type="button" class="link" data-next-source="${esc(item.id)}" title="${esc(source?.title || '')}">原进展</button>
          <button type="button" data-next-dismiss="${esc(item.id)}">暂不跟进</button><button type="button" data-next-confirm="${esc(item.id)}">确认待办</button></div></div>`;
      }).join('')}</section>`;
  }
  function source(item) {
    openp(item.pid);
    tab = '进展时间线';
    render();
    document.querySelector('[data-correct-event="' + CSS.escape(item.sourceEvent) + '"]')?.scrollIntoView({block:'nearest'});
  }
  async function confirm(item) {
    let suggestion = item.title;
    let sourceLabel = '';
    try {
      const response = await window.yantaiFiles?.memoryRead({ stage: item.stage, result: item.result, projectId: item.pid });
      if (response?.ok && response.value.action) {
        suggestion = response.value.action;
        sourceLabel = response.value.source === 'project' ? '来自该项目已确认的跟进动作' : '来自本机通用跟进偏好';
      }
    } catch {}
    if (!pending().some(record => record.id === item.id) || page !== '待办与风险' || selected) return;
    let taskId, learn = false;
    modal('确认下一步待办', (sourceLabel ? '<p class="field full">' + sourceLabel + '</p>' : '') + field('待办内容 *', 'title', 'text', suggestion, true) +
      field('截止日期', 'date', 'date', item.date) +
      select('处理状态', 'state', [['action','待我处理'],['customer','等待客户'],['internal','等待内部']]),
      values => {
        const current = pending().find(record => record.id === item.id);
        if (!current || !values.title.trim() || !values.date) throw Error('请填写待办和截止日期');
        if (data.tasks.some(task => task.pid === current.pid && !task.done && normalize(task.title) === normalize(values.title))) {
          throw Error('此项目已有同名待办，可关闭后选择暂不跟进');
        }
        taskId = id();
        learn = values.title.trim().length <= 140 && normalize(values.title) !== normalize(suggestion);
        data.tasks.push({
          id: taskId, pid: current.pid, title: values.title.trim(), date: values.date, state: values.state,
          done: false, owner: getp(current.pid).owner || '我', sourceEvent: current.sourceEvent, createdDate: today(),
        });
        current.status = 'confirmed';
      }, { drawer: true, async onSaved() {
        if (!learn) return;
        const result = await window.yantaiFiles?.memoryLearn?.({ suggestionId: item.id, taskId });
        if (result && !result.ok) toast('待办已保存，本机记忆暂未更新');
      } });
    document.querySelector('.dialog [name="state"]').value = item.state;
  }
  async function fillRememberedTitles(host) {
    if (!window.yantaiFiles?.memoryReadMany) return;
    const items = pending().slice(0, 200);
    try {
      const response = await yantaiFiles.memoryReadMany(items.map(item => ({
        stage: item.stage, result: item.result, projectId: item.pid,
      })));
      if (!host.isConnected || !response?.ok) return;
      response.value.forEach((value, index) => {
        if (!value.action) return;
        const title = host.querySelector('[data-next-title="' + CSS.escape(items[index].id) + '"]');
        if (title) title.textContent = value.action;
      });
    } catch {}
  }
  function bind() {
    const host = document.querySelector('.today-suggestions');
    if (!host) return;
    void fillRememberedTitles(host);
    host.onclick = event => {
      const button = event.target.closest('button');
      const item = pending().find(row => row.id === (button?.dataset.nextConfirm || button?.dataset.nextSource || button?.dataset.nextDismiss));
      if (!item) return;
      if (button.dataset.nextSource) return source(item);
      if (button.dataset.nextConfirm) return confirm(item);
      window.YantaiImportWorkspace.commit(window.YantaiImportWorkspace.revision(), () => { item.status = 'dismissed'; })
        .then(render, error => toast(error.message));
    };
  }
  window.YantaiNext = { results, afterProgress, panel, bind };
})();
