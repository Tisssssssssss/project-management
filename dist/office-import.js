(() => {
  const fields = {
    name: ['项目名称', '项目', '项目标题'],
    unit: ['客户单位', '客户名称', '建设单位', '客户', '单位名称'],
    stage: ['当前阶段', '项目阶段', '进展阶段'],
    bu: ['行业', '所属行业'],
    owner: ['负责人', '项目负责人'],
    date: ['登记日期', '登记时间', '立项日期'],
    type: ['业务类型', '项目类型'],
    background: ['项目背景', '背景与目标', '项目情况', '需求概述'],
  };
  const importStages = stages.filter(stage => stage !== '历史未知');
  const keys = Object.keys(fields);
  const clean = value => String(value ?? '').trim();
  const normalize = value => clean(value).normalize('NFKC');
  const alias = value => normalize(value).replace(/[\s*:：]/g, '').replace(/[（(]必填[）)]$/, '');
  const text = value => esc(String(value ?? ''));
  const nodes = (element, name) => [...element.getElementsByTagNameNS('*', name)];
  const children = (element, name) => [...element.children].filter(child => child.localName === name);
  const pair = (unit, name) => JSON.stringify([normalize(unit), normalize(name)]);

  function parseOffice(file) {
    let expanded = 0;
    const zip = fflate.unzipSync(file.bytes, { filter(entry) {
      const needed = /^(xl\/(workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)|word\/document\.xml)$/.test(entry.name);
      if (needed && (expanded += entry.originalSize) > 24 * 1024 * 1024) throw Error('文档内容过大，请拆分后导入');
      return needed;
    } });
    function xml(name) {
      if (!zip[name]) throw Error('找不到文档内容，请检查文件格式');
      const source = new TextDecoder().decode(zip[name]);
      if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw Error('文档包含不支持的 XML 声明');
      const doc = new DOMParser().parseFromString(source, 'application/xml');
      if (doc.querySelector('parsererror')) throw Error('文档内容损坏');
      return doc.documentElement;
    }
    const joinText = node => nodes(node, 't').map(t => t.textContent).join('');
    if (/\.docx$/i.test(file.name)) {
      const doc = xml('word/document.xml');
      const body = children(doc, 'body')[0];
      if (!body) throw Error('Word 文档没有正文');
      const tables = children(body, 'tbl').map((table, index) => {
        const rows = children(table, 'tr').map((row, i) => ({
          number: i + 1,
          values: children(row, 'tc').map(cell => children(cell, 'p').map(joinText).join('\n')),
        }));
        if (rows.length && rows.every(row => row.values.length === 2 && keys.some(key => fields[key].some(label => alias(label) === alias(row.values[0]))))) {
          return { name: '表格 ' + (index + 1), rows: [
            { number: 1, values: rows.map(row => row.values[0]) },
            { number: 2, values: rows.map(row => row.values[1]) },
          ] };
        }
        return { name: '表格 ' + (index + 1), rows };
      });
      const labels = children(body, 'p').map(joinText).map(line => line.match(/^\s*([^：:]+)[：:]\s*(.+)$/))
        .filter(match => match && keys.some(key => fields[key].some(label => alias(label) === alias(match[1]))));
      if (labels.length) tables.push({ name: '正文标签', rows: [
        { number: 1, values: labels.map(match => match[1]) },
        { number: 2, values: labels.map(match => match[2]) },
      ] });
      return tables.filter(table => table.rows.length > 1);
    }

    const book = xml('xl/workbook.xml');
    const relationships = nodes(xml('xl/_rels/workbook.xml.rels'), 'Relationship');
    const strings = zip['xl/sharedStrings.xml'] ? nodes(xml('xl/sharedStrings.xml'), 'si').map(joinText) : [];
    const date1904 = ['1', 'true'].includes(nodes(book, 'workbookPr')[0]?.getAttribute('date1904'));
    return nodes(book, 'sheet').flatMap(sheet => {
      const relationId = [...sheet.attributes].find(attribute => attribute.localName === 'id')?.value;
      const relation = relationships.find(item => item.getAttribute('Id') === relationId);
      if (!relation?.getAttribute('Type')?.endsWith('/worksheet')) return [];
      const target = relation.getAttribute('Target');
      const documentPath = target.startsWith('/') ? target.slice(1) : 'xl/' + target;
      const rows = nodes(xml(documentPath), 'row').map((row, index) => {
        const values = [];
        for (const cell of children(row, 'c')) {
          const letters = cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
          const column = letters ? [...letters].reduce((n, char) => n * 26 + char.charCodeAt(0) - 64, 0) - 1 : values.length;
          if (column > 255) continue;
          const kind = cell.getAttribute('t');
          const raw = children(cell, 'v')[0]?.textContent ?? '';
          values[column] = kind === 's' ? (strings[Number(raw)] ?? '') :
            kind === 'inlineStr' ? joinText(cell) :
            kind === 'e' || kind === 'b' ? '' : (!kind || kind === 'n') && raw && Number.isFinite(Number(raw)) ? Number(raw) : raw;
        }
        return { number: Number(row.getAttribute('r')) || index + 1, values };
      }).filter(row => row.values.some(value => clean(value)));
      return rows.length > 1 ? [{ name: sheet.getAttribute('name'), rows, date1904 }] : [];
    });
  }

  function importDate(value, date1904) {
    if (typeof value === 'number' && value >= (date1904 ? 0 : 1) && value <= 100000) {
      const origin = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, value < 60 ? 31 : 30);
      if (!date1904 && Math.floor(value) === 60) return String(value);
      return new Date(origin + Math.floor(value) * 86400000).toISOString().slice(0, 10);
    }
    const raw = normalize(value);
    const match = raw.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:T.*)?$/);
    return match ? [match[1], match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-') : raw;
  }

  function validateRow(row, existing) {
    if (!row.name || !row.unit) return '缺少项目名称或客户单位';
    if (row.bu === '其他' || row.bu.length > 40) return '请填写具体行业名称，最多 40 字';
    if (row.stage && !importStages.includes(row.stage)) return '请选择有效的项目阶段';
    if (row.date && !existing) {
      const date = new Date(row.date + 'T00:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== row.date || row.date > today()) return '登记日期须有效且不晚于今天';
    }
    return '';
  }

  const ledgerColumns = {
    amount: '金额', unit: '单位', kind: '金额类型', basis: '计费周期',
    followup: '最近跟进日期', progress: '最新进展', next: '下一步行动', due: '截止日期',
  };

  function validDate(date) {
    const parsed = new Date(date + 'T00:00:00Z');
    return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === date;
  }

  function planDetails(item) {
    const v = item.details;
    const project = item.project;
    const day = today();
    const firstDate = project?.createdDate || item.values.date || day;
    const planned = { notes: [] };
    if (v.progress) {
      if (!validDate(v.followup) || v.followup < firstDate || v.followup > day) {
        planned.notes.push('进展未选入：最近跟进日期须在登记日期与今天之间');
      } else {
        const [title, ...lines] = v.progress.split(/\r?\n/);
        const body = lines.join('\n').trim();
        if (project?.events?.some(event => event.date === v.followup && clean(event.title) === title.trim() && clean(event.body) === body)) {
          planned.notes.push('相同进展已存在');
        } else planned.progress = { date: v.followup, title: title.trim(), body };
      }
    }
    if (v.amount) {
      const kinds = { 预算: 'budget', 预算线索: 'budget', 报价: 'quote', 报价金额: 'quote', 合同: 'contract', 合同金额: 'contract', 合同签约: 'contract', 参考金额: 'reference' };
      const bases = { 年度: 'annual', 年度服务费: 'annual', 月度: 'monthly', 月度服务费: 'monthly', 全周期: 'total', 全周期总额: 'total', 总额: 'total' };
      try {
        const kind = kinds[v.kind], basis = bases[v.basis];
        if (!Object.hasOwn(kinds, v.kind) || !Object.hasOwn(bases, v.basis) || !['元', '万元'].includes(v.unit)) {
          throw Error('须填写有效的金额类型、单位和计费周期');
        }
        const cents = window.YunchengV3.cents(v.amount, v.unit);
        if (cents <= 0) throw Error('金额须大于 0');
        if (project && data.ledger.some(row => row.pid === project.id && row.kind === kind && row.basis === basis && row.cents === cents)) {
          planned.notes.push('相同金额已存在');
        } else {
          planned.amount = { kind, basis, cents, date: day, title: '台账导入 · ' + v.kind, confirmed: kind !== 'contract' && kind !== 'reference' };
          planned.notes.push(kind === 'contract' ? '合同金额按导入日登记为待确认' : '金额按导入日登记');
        }
      } catch (error) {
        planned.notes.push('金额未选入：' + error.message);
      }
    }
    if (v.next) {
      if (!validDate(v.due) || v.due < firstDate) {
        planned.notes.push('待办未选入：须填写有效的截止日期');
      } else if (project && data.tasks.some(task => task.pid === project.id && clean(task.title) === v.next && task.date === v.due)) {
        planned.notes.push('相同待办已存在');
      } else planned.task = { title: v.next, date: v.due };
    }
    return planned;
  }

  function appendDetails(project, plan, recordedAt, note) {
    if (plan.progress) {
      (project.events ??= []).push({ ...plan.progress, id: id(), type: '台账导入', source: '资料库导入', recordedAt, key: false });
      note('导入项目进展', project.id, plan.progress.title);
    }
    if (plan.amount) {
      data.ledger.push({ ...plan.amount, id: id(), pid: project.id, source: '台账导入 · 原表无金额发生日期', recordedAt, contractId: null });
      note('导入金额报价', project.id, plan.amount.title);
    }
    if (plan.task) {
      data.tasks.push({ ...plan.task, id: id(), pid: project.id, state: 'action', done: false, owner: project.owner || '我', createdDate: today() });
      note('导入待办', project.id, plan.task.title);
    }
  }

  function open() {
    let busy = false;
    let file;
    modal('导入 Excel / Word', `
      <div class="field full office-template-panel">
        <h3>下载导入模板</h3>
        <p>项目名称和客户单位必填。日期格式为 YYYY-MM-DD，其他行业请填写具体名称。</p>
        <div class="office-template-actions">
          <button type="button" data-office-template="xlsx">下载 Excel 模板</button>
          <button type="button" data-office-template="docx">下载 Word 模板</button>
        </div>
        <p class="muted small">Excel 和 Word 均按项目台账排列，每行填写一个项目。填写的金额、进展和待办可在预览中核对后导入。</p>
        <p class="muted small" data-template-status role="status" hidden></p>
        <h3>上传填写好的文件</h3>
        <div class="office-template-actions">
          <button type="button" data-office-choose>选择文件</button>
          <span data-office-filename>尚未选择 .xlsx 或 .docx 文件</span>
        </div>
      </div>`, () => {}, { readonly: true, canClose: () => !busy });
    const dialog = document.querySelector('.dialog');
    dialog.classList.add('office-template-dialog');
    dialog.querySelector('.eyebrow').remove();
    dialog.querySelector('.draft-status').remove();
    dialog.querySelector('.cancel').textContent = '取消';
    const showError = dialog.querySelector('.formerror');
    const status = dialog.querySelector('[data-template-status]');
    const choose = dialog.querySelector('[data-office-choose]');
    const upload = document.createElement('button');
    upload.className = 'primary';
    upload.type = 'button';
    upload.textContent = '上传并识别';
    upload.dataset.officeUpload = '';
    upload.disabled = true;
    dialog.querySelector('.formfoot').append(upload);

    async function run(operation, trigger) {
      if (busy) return;
      busy = true;
      trigger.disabled = true;
      showError.textContent = '';
      try {
        await operation();
      } catch (error) {
        if (dialog.isConnected) showError.textContent = error.message;
        else toast(error.message);
      } finally {
        busy = false;
        if (dialog.isConnected) {
          trigger.disabled = false;
          trigger.focus();
        }
      }
    }

    for (const button of dialog.querySelectorAll('[data-office-template]')) {
      button.onclick = () => run(async () => {
        status.hidden = true;
        const result = await yantaiFiles.saveTemplate(button.dataset.officeTemplate);
        if (!result.ok) throw Error('模板保存失败：' + result.error);
        if (!result.value) return;
        status.textContent = '已保存：' + result.value;
        status.hidden = false;
      }, button);
    }

    choose.onclick = () => run(async () => {
      const picked = await yantaiFiles.pickImport();
      if (!picked.ok) throw Error('无法读取文件：' + picked.error);
      if (!picked.value) return;
      file = picked.value;
      dialog.querySelector('[data-office-filename]').textContent = file.name;
      upload.disabled = false;
    }, choose);

    upload.onclick = () => run(() => {
      if (!file) return;
      const sources = parseOffice(file);
      if (!sources.length) throw Error('未找到可导入的项目，请填写模板或检查表格内容。');
      busy = false;
      dialog.querySelector('.close').click();
      preview(file, sources);
    }, upload);
    choose.focus();
  }

  function preview(file, sources) {
    const workspace = window.YantaiImportWorkspace;
    const revisionAtPreview = workspace.revision();
    let importing = false;
    const existing = new Map();
    for (const project of data.projects) {
      const key = pair(project.unit, project.name);
      if (!existing.has(key)) existing.set(key, []);
      existing.get(key).push(project);
    }
    const repeated = data.projects.some(project => project.files?.some(item => item.importDigest === file.digest));
    const option = (value, label) => `<option value="${text(value)}">${text(label)}</option>`;
    modal('导入 Excel / Word', `
      <div class="office-import">
        <div class="office-source"><strong>${text(file.name)}</strong><span>仅在本机解析</span></div>
        ${repeated ? '<p class="office-notice" role="status">此文件已导入过。匹配到已有项目的行默认跳过。</p>' : ''}
        <div class="office-selectors">
          <label>数据来源<select data-source>${sources.map((source, i) => option(i, source.name)).join('')}</select></label>
          <label>表头行<select data-header></select></label>
        </div>
        <details class="office-match"><summary>字段匹配 <span data-match-count></span></summary><div class="office-mapping"></div></details>
        <h3>项目预览</h3>
        <p class="office-hint" data-office-reference hidden>可补录金额、进展和待办。原文件会关联到资料档案。台账未提供竞争分析字段，归档状态供核对。</p>
        <p class="office-hint">已有项目默认只补录可导入的明细，基本信息沿用原记录。新项目未填写阶段或日期时，分别使用「需求调研」和今天。</p>
        <div class="office-rows"></div>
      </div>`, () => {}, { drawer: true, readonly: true, canClose: () => !importing });
    const dialog = document.querySelector('.dialog');
    dialog.classList.add('office-drawer');
    const form = dialog.querySelector('form');
    const ui = selector => dialog.querySelector(selector);
    const footer = ui('.formfoot');
    const summary = ui('.draft-status');
    const status = document.createElement('div');
    status.className = 'office-import-feedback';
    const guidance = document.createElement('span');
    guidance.className = 'office-import-guidance';
    guidance.id = 'office-import-guidance';
    guidance.setAttribute('role', 'status');
    const review = document.createElement('button');
    review.type = 'button';
    review.className = 'link';
    review.textContent = '定位待处理行';
    status.append(summary, guidance, review);
    footer.prepend(status);
    const cancel = ui('.cancel');
    cancel.textContent = '取消';
    ui('.eyebrow').remove();
    const apply = document.createElement('button');
    apply.type = 'button';
    apply.className = 'primary';
    apply.textContent = '确认导入';
    footer.append(apply);
    let source, header, columns, mapping, ledgerMapping, model;

    function setSource() {
      source = sources[Number(ui('[data-source]').value)];
      const candidates = source.rows.slice(0, Math.min(source.rows.length - 1, 30));
      ui('[data-header]').innerHTML = candidates.map((row, i) => option(i, '第 ' + row.number + ' 行')).join('');
      const best = candidates.map(row => keys.filter(key => row.values.some(value => fields[key].some(label => alias(value) === alias(label)))).length);
      ui('[data-header]').value = best.indexOf(Math.max(...best));
      setHeader();
    }

    function setHeader() {
      header = Number(ui('[data-header]').value);
      columns = source.rows[header].values;
      ledgerMapping = Object.fromEntries(Object.entries(ledgerColumns).map(([key, label]) =>
        [key, columns.findIndex(column => alias(column) === label)]));
      ui('[data-office-reference]').hidden = !Object.values(ledgerMapping).some(index => index >= 0);
      mapping = Object.fromEntries(keys.map(key => [key, columns.findIndex(value => fields[key].some(label => alias(label) === alias(value)))]));
      ui('.office-mapping').innerHTML = keys.map(key => `<label>${fields[key][0]}${key === 'name' || key === 'unit' ? ' *' : ''}<select data-map="${key}">${option(-1, '不导入')}${Array.from(columns, (value, i) => option(i, clean(value) || '第 ' + (i + 1) + ' 列')).join('')}</select></label>`).join('');
      ui('.office-mapping').querySelectorAll('select').forEach(select => { select.value = mapping[select.dataset.map]; });
      setRows();
    }

    function setRows() {
      const matched = keys.filter(key => mapping[key] >= 0).length;
      ui('[data-match-count]').textContent = `已匹配 ${matched} / ${keys.length}`;
      ui('.office-match').open = mapping.name < 0 || mapping.unit < 0;
      const rows = source.rows.slice(header + 1).filter(row => row.values.some(value => clean(value)));
      if (rows.length > 500) {
        model = [];
        ui('.office-rows').textContent = '每个工作表最多导入 500 行，请拆分文件。';
        updateSummary();
        return;
      }
      model = rows.map(sourceRow => ({
        number: sourceRow.number,
        values: Object.fromEntries(keys.map(key => {
          const value = sourceRow.values[mapping[key]];
          return [key, key === 'date' ? importDate(value, source.date1904) : clean(value)];
        })),
        details: Object.fromEntries(Object.entries(ledgerMapping).map(([key, index]) => {
          const value = sourceRow.values[index];
          return [key, ['followup', 'due'].includes(key) ? importDate(value, source.date1904) : clean(value)];
        })),
        choice: null,
      }));
      updateRows();
    }

    function evaluate() {
      const counts = new Map();
      for (const item of model) {
        const key = pair(item.values.unit, item.values.name);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      for (const item of model) {
        const key = pair(item.values.unit, item.values.name);
        const matches = existing.get(key) || [];
        item.project = matches.length === 1 ? matches[0] : null;
        const duplicate = counts.get(key) > 1 && item.values.name && item.values.unit;
        item.error = matches.length > 1 ? '工作区存在多个同名项目' : validateRow(item.values, item.project);
        item.plan = planDetails(item);
        item.hasDetails = Boolean(item.plan.progress || item.plan.amount || item.plan.task);
        const defaultMode = item.error || duplicate ? 'skip' : item.project ? (item.hasDetails ? 'details' : 'skip') : 'create';
        const allowed = item.project ? ['skip', ...(item.hasDetails ? ['details'] : []), 'fill', 'update'] : ['skip', 'create'];
        const choice = item.choice?.mode;
        const sameProject = item.choice?.key === key;
        item.mode = allowed.includes(choice) && (choice === 'skip' || sameProject) ? choice : defaultMode;
      }
      const selectedPairs = new Set();
      const duplicates = new Set();
      for (const item of model.filter(item => item.mode !== 'skip' && !item.error)) {
        const key = pair(item.values.unit, item.values.name);
        if (selectedPairs.has(key)) duplicates.add(key);
        selectedPairs.add(key);
      }
      for (const item of model) {
        const key = pair(item.values.unit, item.values.name);
        if (!item.error && duplicates.has(key)) item.error = '重复项目，请只选一行';
        item.duplicate = counts.get(key) > 1;
      }
    }

    function rowModes(item) {
      return item.project ? [['skip', '跳过'], ...(item.hasDetails ? [['details', '仅补录明细']] : []),
        ['fill', '仅补空字段并导入明细'], ['update', '更新有值字段并导入明细']] : [['skip', '跳过'], ['create', '新增项目']];
    }

    function detailText(item) {
      const { plan, details } = item;
      return [plan.progress && '进展：' + details.followup + ' ' + details.progress,
        plan.amount && '金额：' + [details.kind, details.amount + details.unit, details.basis].join(' '),
        plan.task && '待办：' + details.next + ' · ' + details.due,
        ...plan.notes].filter(Boolean).join(' ｜ ');
    }

    function rowStatus(item) {
      if (item.duplicate) return '文件内同名 · 只选一行';
      if (item.project) return item.mode === 'skip' ? '已有项目 · 跳过' : item.mode === 'details' ? '已有项目 · 补录明细' : '已有项目 · 已选更新';
      return item.mode === 'skip' ? '已跳过' : '可新增';
    }

    function updateRows() {
      evaluate();
      ui('.office-rows').innerHTML = model.map((item, i) => {
        const title = item.values.name || '未填写项目名称';
        const modes = rowModes(item);
        return `<details class="office-row" data-row="${i}">
          <summary><span><strong>${text(title)}</strong><small>第 ${item.number} 行 · ${text(item.values.unit || '未填写客户单位')}</small></span>
          <span class="office-status ${item.error ? 'office-invalid' : ''}">${text(item.error || rowStatus(item))}</span></summary>
          <div class="office-row-body">
            <label>导入方式<select data-mode>${modes.map(([value, label]) => option(value, label)).join('')}</select></label>
            <p class="office-hint office-ledger-detail" ${detailText(item) ? '' : 'hidden'}>${text(detailText(item))}</p>
            <div class="office-values">${keys.map(key => {
              const current = item.project?.[key === 'date' ? 'createdDate' : key];
              const value = item.values[key];
              const old = `<small data-old="${key}" ${item.project ? '' : 'hidden'}>现有值 · ${text(current || '空')}</small>`;
              const input = key === 'stage'
                ? `<select data-value="stage">${option('', '未填写')}${value && !importStages.includes(value) ? option(value, value + '（待修正）') : ''}${importStages.map(stage => option(stage, stage)).join('')}</select>`
                : key === 'background' ? `<textarea data-value="${key}" rows="2">${text(value)}</textarea>`
                  : `<input data-value="${key}" value="${text(value)}" ${key === 'date' && item.project ? 'disabled' : ''}>`;
              return `<label>${fields[key][0]}${input}${old}</label>`;
            }).join('')}</div>
          </div></details>`;
      }).join('') || '<p>没有可预览的记录。</p>';
      ui('.office-rows').querySelectorAll('[data-row]').forEach((element, i) => {
        element.querySelector('[data-mode]').value = model[i].mode;
        element.querySelector('[data-value="stage"]').value = model[i].values.stage;
      });
      updateSummary();
    }

    function reviewIndex() {
      const invalid = model.findIndex(item => item.error);
      return invalid >= 0 ? invalid : model.findIndex(item => item.mode === 'skip');
    }

    review.onclick = () => {
      const row = ui(`[data-row="${reviewIndex()}"]`);
      if (!row) return;
      row.open = true;
      row.scrollIntoView({ block: 'nearest' });
      const index = Number(row.dataset.row);
      const item = model[index];
      const missing = !item.values.name ? 'name' : !item.values.unit ? 'unit' : null;
      row.querySelector(missing ? `[data-value="${missing}"]` : item.error ? 'summary' : '[data-mode]')?.focus();
    };

    function updateSummary() {
      const chosen = model.filter(item => item.mode !== 'skip' && !item.error);
      const creates = chosen.filter(item => item.mode === 'create').length;
      const detailCount = chosen.reduce((total, item) => total + ['progress', 'amount', 'task'].filter(key => item.plan[key]).length, 0);
      summary.textContent = `新增 ${creates} · 更新 ${chosen.length - creates} · 跳过 ${model.length - chosen.length}` + (detailCount ? ` · 明细 ${detailCount}` : '');
      const errors = model.filter(item => item.error).length;
      const missingMapping = mapping.name < 0 || mapping.unit < 0;
      guidance.textContent = chosen.length ? (errors ? `${errors} 行待修正，确认时会跳过这些行。` : '') :
        !model.length ? '当前表没有可导入的项目。' :
        missingMapping ? '请匹配项目名称和客户单位，或在预览中补齐。' :
        errors ? '请展开待处理行并修正提示中的字段。' :
        '当前记录均为跳过，展开项目并选择导入方式。';
      review.hidden = !(errors || (!chosen.length && model.length));
      apply.disabled = !chosen.length;
      apply.setAttribute('aria-describedby', 'office-import-guidance');
    }

    ui('[data-source]').onchange = setSource;
    ui('[data-header]').onchange = setHeader;
    ui('.office-mapping').onchange = event => {
      mapping[event.target.dataset.map] = Number(event.target.value);
      setRows();
    };
    ui('.office-rows').oninput = event => {
      const element = event.target.closest('[data-row]');
      if (!element) return;
      const index = Number(element.dataset.row);
      const item = model[index];
      if (event.target.hasAttribute('data-mode')) {
        item.choice = { mode: event.target.value, key: pair(item.values.unit, item.values.name) };
      } else if (event.target.dataset.value) {
        const key = event.target.dataset.value;
        item.values[key] = key === 'date' ? importDate(event.target.value, source.date1904) : clean(event.target.value);
      }
      evaluate();
      ui('.office-rows').querySelectorAll('[data-row]').forEach((row, i) => {
        const current = model[i];
        const mode = row.querySelector('[data-mode]');
        const options = rowModes(current);
        if ([...mode.options].map(option => option.value).join() !== options.map(([value]) => value).join()) {
          mode.innerHTML = options.map(([value, label]) => option(value, label)).join('');
        }
        const details = row.querySelector('.office-ledger-detail');
        details.textContent = detailText(current);
        details.hidden = !details.textContent;
        mode.value = current.mode;
        const status = row.querySelector('.office-status');
        status.classList.toggle('office-invalid', Boolean(current.error));
        status.textContent = current.error || rowStatus(current);
        row.querySelector('summary strong').textContent = current.values.name || '未填写项目名称';
        row.querySelector('summary small').textContent = `第 ${current.number} 行 · ${current.values.unit || '未填写客户单位'}`;
        row.querySelector('[data-value="date"]').disabled = Boolean(current.project);
        row.querySelectorAll('[data-old]').forEach(old => {
          old.hidden = !current.project;
          const key = old.dataset.old;
          old.textContent = '现有值 · ' + (current.project?.[key === 'date' ? 'createdDate' : key] || '空');
        });
      });
      updateSummary();
    };

    apply.onclick = async () => {
      if (importing || workspace.revision() !== revisionAtPreview) {
        ui('.formerror').textContent = '工作区有变更，请重新打开导入并确认预览。';
        return;
      }
      const chosen = model.filter(item => item.mode !== 'skip' && !item.error);
      if (!chosen.length) return;
      let attachment, stored = false;
      importing = true;
      for (const control of [...form.elements, ui('.close')]) control.disabled = true;
      apply.textContent = '正在导入…';
      ui('.formerror').textContent = '';
      try {
        const needsAttachment = chosen.some(item => !item.project?.files?.some(entry => !entry.deletedAt && entry.importDigest === file.digest));
        if (needsAttachment) {
          const result = await yantaiFiles.attachImport(file.token);
          if (!result.ok) throw Error(result.error);
          attachment = { ...result.value, importDigest: file.digest };
        }
        const ids = await workspace.commit(revisionAtPreview, note => {
          const ids = [];
          const recordedAt = new Date().toISOString();
          for (const item of chosen) {
            const values = item.values;
            let project = item.project && data.projects.find(entry => entry.id === item.project.id);
            if (!project) {
              const date = values.date || today();
              const stage = values.stage || '需求调研';
              project = {
                id: id(), name: values.name, unit: values.unit, date, createdDate: date, workPlanRecordedOn: today(),
                owner: values.owner || '我', bu: values.bu || undefined, type: values.type, background: values.background, stage,
                quotes: [], competitors: [], events: [], files: [], archiveHistory: [], starred: false,
                stageHistory: [{ id: id(), date, stage, recordedAt, source: '资料库导入' }],
              };
              data.projects.unshift(project);
            } else if (item.mode !== 'details') {
              for (const key of ['owner', 'bu', 'type', 'background']) {
                if (values[key] && (item.mode === 'update' || !clean(project[key]))) project[key] = values[key];
              }
              if (item.mode === 'update' && values.stage && values.stage !== project.stage) {
                (project.stageHistory ??= []).push({ id: id(), date: today(), stage: values.stage, recordedAt, source: '资料库导入' });
              }
            }
            appendDetails(project, item.plan, recordedAt, note);
            project.files ??= [];
            if (attachment && !project.files.some(entry => !entry.deletedAt && entry.importDigest === file.digest)) project.files.push({ ...attachment });
            note('资料库导入', project.id, file.name);
            ids.push(project.id);
          }
          return ids;
        });
        stored = true;
        const result = summary.textContent;
        importing = false;
        ui('.close').disabled = false;
        ui('.close').click();
        showResult(result, ids);
      } catch (error) {
        if (!stored) {
          if (attachment) await yantaiFiles.discardImport(file.token).catch(() => {});
        }
        if (!dialog.isConnected) return;
        ui('.formerror').textContent = error.message;
        importing = false;
        for (const control of [...form.elements, ui('.close')]) control.disabled = false;
        apply.textContent = '确认导入';
        updateRows();
      }
    };
    form.onsubmit = event => event.preventDefault();
    setSource();
    ui('[data-source]').focus();
  }

  function showResult(message, ids) {
    render();
    const links = ids.map(pid => {
      const project = getp(pid);
      return `<button type="button" class="link" data-import-project="${text(pid)}">${text(project.name)} · ${text(project.unit)}</button>`;
    }).join('');
    modal('导入完成', `<div class="field full"><strong>${text(message)}</strong><p>已写入本机工作区。原文件可从相关项目的资料列表打开。</p><div class="office-result">${links}</div></div>`, () => {}, { readonly: true });
    const dialog = document.querySelector('.dialog');
    dialog.querySelector('.draft-status').remove();
    dialog.querySelector('.office-result').onclick = event => {
      const button = event.target.closest('[data-import-project]');
      if (!button) return;
      dialog.querySelector('.close').click();
      nav('项目台账');
      openp(button.dataset.importProject);
    };
    dialog.querySelector('.office-result button')?.focus();
  }

  window.YantaiOfficeImport = { open };
})();
