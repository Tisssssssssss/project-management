(() => {
  const schemas = {
    progress: {
      title: '进展时间线',
      fields: {
        date: '进展日期', time: '进展时间', stage: '项目进展', title: '进展标题', body: '进展说明',
        participants: '相关人员', next: '下一步行动', nextState: '下一步状态', due: '截止或预计反馈日期',
      },
    },
    finance: {
      title: '金额报价',
      fields: {
        kind: '记录类型', title: '名称 / 版本', date: '发生日期', time: '发生时间', value: '金额',
        unit: '原始单位', basis: '计费口径',
      },
    },
    competition: {
      title: '竞争分析',
      fields: {
        name: '竞争方名称', product: '产品 / 方案', date: '信息日期', status: '信息状态',
        strength: '对方优势', strategy: '我方应对措施',
      },
    },
  };
  const kinds = { 预算: 'budget', 报价: 'quote', 合同签约: 'contract' };
  const bases = { 全周期总额: 'total', 年度服务费: 'annual', 月度服务费: 'monthly' };
  const taskStates = { 待我处理: 'action', 等待客户: 'customer', 等待内部: 'internal' };
  const clean = value => String(value ?? '').trim();
  function timeValue(value) {
    if (typeof value === 'number' && value >= 0 && value < 1) {
      const minutes = Math.floor(value * 1440 + 0.000001);
      return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
    }
    const raw = clean(value).normalize('NFKC');
    const match = raw.match(/^(\d{1,2}):(\d{2})(?::00)?$/);
    return match ? match[1].padStart(2, '0') + ':' + match[2] : raw;
  }

  function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
  }

  function read(sources, { alias, importDate }) {
    return sources.flatMap(source => {
      const schema = schemas[source.detail];
      const [header, ...rows] = source.rows;
      if (!header) return [];
      const labels = header.values.map(alias);
      const items = rows.filter(row => row.values.some(value => clean(value)));
      if (items.length > 500) throw Error(schema.title + '最多导入 500 条，请拆分文件。');
      return items.map(row => {
        const cell = label => row.values[labels.indexOf(alias(label))];
        const values = Object.fromEntries(Object.entries(schema.fields).map(([key, label]) => [
          key, key === 'date' || key === 'due' ? importDate(cell(label), source.date1904) :
            key === 'time' ? timeValue(cell(label)) : clean(cell(label)),
        ]));
        return {
          type: source.detail, row: row.number, values,
          name: clean(cell('项目名称')), unit: clean(cell('客户单位')),
          inherit: source.inherit, choice: null,
        };
      });
    });
  }

  function validate(item, project, day, stages, model) {
    const v = item.values;
    if (!project) throw Error('找不到唯一关联项目，请核对项目名称和客户单位');
    if (!validDate(v.date) || v.date > day || (item.type !== 'competition' && v.date < project.createdDate)) {
      throw Error(item.type === 'competition' ? '信息日期须有效且不晚于今天' : '日期须在项目登记日期与今天之间');
    }
    if (v.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.time)) throw Error('时间格式为 HH:MM');
    if (item.type === 'progress') {
      if (!v.title || !v.body || !stages.includes(v.stage)) throw Error('请填写有效的项目进展、标题和说明');
      if (v.next && (!validDate(v.due) || v.due < v.date || (v.nextState && !Object.hasOwn(taskStates, v.nextState)))) {
        throw Error('下一步截止日期不能早于进展日期，且须使用有效的待办状态');
      }
      return { ...v, type: v.stage, nextState: taskStates[v.nextState] || 'action' };
    }
    if (item.type === 'finance') {
      if (!v.title || !Object.hasOwn(kinds, v.kind) || !Object.hasOwn(bases, v.basis) || !['元', '万元'].includes(v.unit)) {
        throw Error('请填写名称、记录类型、原始单位和计费口径');
      }
      const cents = model.cents(v.value, v.unit);
      if (cents <= 0) throw Error('金额必须大于 0');
      return { ...v, kind: kinds[v.kind], basis: bases[v.basis], cents };
    }
    if (!v.name || (v.status && !['待核实', '已确认', '已确认（演示）'].includes(v.status))) {
      throw Error('请填写竞争方名称，信息状态为待核实或已确认');
    }
    return { ...v, status: ['已确认', '已确认（演示）'].includes(v.status) ? '已确认（演示）' : '待核实' };
  }

  function signature(type, v) {
    const values = type === 'progress'
      ? [v.date, v.time, v.type, v.title, v.body, v.communication?.participants ?? v.participants]
      : type === 'finance' ? [v.date, v.time, v.kind, v.title, v.cents, v.basis]
        : [v.date, v.name, v.product, v.status, v.strength, v.strategy];
    return JSON.stringify(values.map(clean));
  }

  function existingSignatures(workspace) {
    const result = new Map();
    const remember = (pid, type, row) => {
      const key = pid + ':' + type;
      if (!result.has(key)) result.set(key, new Set());
      result.get(key).add(signature(type, row));
    };
    for (const project of workspace.projects) {
      for (const row of project.events || []) remember(project.id, 'progress', row);
      for (const row of project.competitors || []) remember(project.id, 'competition', row);
    }
    for (const row of workspace.ledger) remember(row.pid, 'finance', row);
    return result;
  }

  function append(item, project, workspace, { id, note, recordedAt, today, stageAt }) {
    const v = item.record;
    if (item.type === 'progress') {
      const event = {
        id: id(), date: v.date, time: v.time, type: v.stage, title: v.title, body: v.body,
        key: false, source: '资料库导入', recordedAt,
        communication: { participants: v.participants, conclusion: v.body },
      };
      project.events.push(event);
      if (stageAt(project, v.date) !== v.stage) {
        project.stageHistory.push({ id: id(), date: v.date, stage: v.stage, recordedAt, source: v.title, eventId: event.id });
      }
      if (v.next) workspace.tasks.push({
        id: id(), pid: project.id, title: v.next, date: v.due, state: v.nextState,
        done: false, contact: '', owner: project.owner || '我', sourceEvent: event.id, createdDate: today,
      });
      note('导入项目进展', project.id, v.title);
    } else if (item.type === 'finance') {
      workspace.ledger.push({
        id: id(), pid: project.id, date: v.date, time: v.time, kind: v.kind, title: v.title,
        cents: v.cents, basis: v.basis, confirmed: true, source: '资料库导入', recordedAt, contractId: null,
      });
      note('导入金额报价', project.id, v.title);
    } else {
      (project.competitors ??= []).push({
        name: v.name, product: v.product, date: v.date, status: v.status,
        strength: v.strength, strategy: v.strategy,
      });
      note('导入竞争分析', project.id, v.name);
    }
  }

  const api = { schemas, read, validate, signature, existingSignatures, append };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.YantaiOfficeDetails = api;
})();
