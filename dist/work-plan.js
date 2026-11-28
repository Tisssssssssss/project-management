(function (root) {
  const actions = {
    需求调研: ['核对客户需求和缺失资料', '确认决策人和下一次沟通时间'],
    方案交流: ['整理待确认的方案问题', '确认评审时间和参与人'],
    报价商务: ['核对报价有效期和商务节点', '整理待确认的报价范围'],
    招投标: ['核对提交截止时间和材料缺口', '复核授权文件与签章要求'],
    已签约: ['确认交付负责人和启动会时间', '整理需要交接的合同范围'],
    交付实施: ['核对阻塞事项和下一里程碑', '确认部署依赖和责任人'],
    运维服务: ['核对工单和巡检遗留问题', '确认下一次巡检安排'],
  };
  const resultActions = {
    customer: ['跟进客户反馈', '整理需要客户确认的问题'],
    internal: ['确认内部处理进度', '明确协同事项的负责人'],
    action: null,
  };
  function dayOf(date) {
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }
  function plusDay(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return '';
    const day = new Date(date + 'T12:00:00');
    if (!Number.isFinite(day.getTime())) return '';
    day.setDate(day.getDate() + 1);
    return dayOf(day);
  }
  function plan(workspace, day) {
    const rows = [];
    for (const project of workspace.projects) {
      const stage = project.stage;
      if (project.archived || stage === '暂停') continue;
      const previous = (workspace.nextSuggestions || []).find(item =>
        item.pid === project.id && item.status === 'pending');
      if (!project.workPlanRecordedOn && !previous) continue;

      const task = workspace.tasks.filter(t => t.pid === project.id && !t.done && t.state !== 'done' && t.date)
        .sort((a, b) => a.date.localeCompare(b.date))[0];
      if (task) {
        rows.push({ pid: project.id, taskId: task.id, title: task.title, date: task.date,
          kind: 'existing', reason: '已有待办' });
        continue;
      }
      const events = (project.events || []).filter(e => !e.voided);
      const latest = events.sort((a, b) => (b.date + (b.recordedAt || '')).localeCompare(a.date + (a.recordedAt || '')))[0];
      if (latest && !previous) continue;
      if (previous && (previous.stage !== stage || !events.some(event => event.id === previous.sourceEvent))) continue;
      const base = previous?.date || plusDay(project.workPlanRecordedOn);
      if (!base) continue;
      const result = previous?.result || '';
      const key = JSON.stringify([project.id, previous?.sourceEvent || 'new', stage]);
      const decision = workspace.workPlanDecisions?.[key];
      if (decision?.kind === 'accept' || decision?.kind === 'skip') continue;
      const date = decision?.until || base;
      const templates = actions[stage] || ['确认项目的下一步行动'];
      const contextual = resultActions[result] || [];
      const options = [...templates, ...contextual];
      const waiting = date > day;
      rows.push({ key, pid: project.id, stage, result, options, date, sourceEvent: previous?.sourceEvent, suggestionId: previous?.id,
        kind: waiting ? 'waiting' : 'suggestion',
        reason: decision?.until ? '你已推迟这项建议' : previous ? '根据最近一次进展' : '新项目的首次跟进' });
    }
    return rows.sort((a, b) => a.date.localeCompare(b.date) ||
      Number(b.stage === '招投标') - Number(a.stage === '招投标'));
  }
  const api = { dayOf, plusDay, plan };
  if (typeof module === 'object') module.exports = api;
  else root.YantaiWorkPlan = api;
})(globalThis);
