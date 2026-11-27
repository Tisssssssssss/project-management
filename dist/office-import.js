(() => {
  const detailImport = window.YantaiOfficeDetails;
  const detailTypes = new Map(Object.entries(detailImport.schemas).map(([key, schema]) => [schema.title, key]));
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
  const alias = value => normalize(value).replace(/[\s*:：]/g, '');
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
      const tables = [];
      let detail;
      for (const element of body.children) {
        if (element.localName === 'p') {
          const title = clean(joinText(element));
          if (detailTypes.has(title)) detail = detailTypes.get(title);
          if (title === '项目基本信息') detail = undefined;
          continue;
        }
        if (element.localName !== 'tbl') continue;
        const rows = children(element, 'tr').map((row, i) => ({
          number: i + 1,
          values: children(row, 'tc').map(cell => children(cell, 'p').map(joinText).join('\n')),
        }));
        const name = detail ? detailImport.schemas[detail].title : '表格 ' + (tables.length + 1);
        const fieldLabels = detail ? [...Object.values(detailImport.schemas[detail].fields), '项目名称', '客户单位']
          : Object.values(fields).flat();
        const allowed = new Set(fieldLabels.map(alias));
        const vertical = rows.length && rows.every(row => row.values.length === 2 && allowed.has(alias(row.values[0])));
        tables.push({ name, detail, inherit: Boolean(detail), rows: vertical ? [
          { number: 1, values: rows.map(row => row.values[0]) },
          { number: 2, values: rows.map(row => row.values[1]) },
        ] : rows });
      }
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
      const name = sheet.getAttribute('name');
      if (clean(name) === '填写说明') return [];
      return rows.length > 1 ? [{ name, detail: detailTypes.get(clean(name)), rows, date1904 }] : [];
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
        <p class="muted small">模板含项目基本信息、进展时间线、金额报价和竞争分析。明细可留空。</p>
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
      const details = detailImport.read(sources.filter(source => source.detail), { alias, importDate });
      preview(file, sources.filter(source => !source.detail), details);
    }, upload);
    choose.focus();
  }

  function preview(file, sources, detailItems) {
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
        ${sources.length ? `
        <div class="office-selectors">
          <label>数据来源<select data-source>${sources.map((source, i) => option(i, source.name)).join('')}</select></label>
          <label>表头行<select data-header></select></label>
        </div>
        <details class="office-match"><summary>字段匹配 <span data-match-count></span></summary><div class="office-mapping"></div></details>
        <h3>项目预览</h3>
        <p class="office-hint">已有项目默认跳过，登记日期沿用原记录。新项目未填写阶段或日期时，分别使用「需求调研」和今天。</p>
        <div class="office-rows"></div>
        ` : ''}
        ${detailItems.length ? `<h3>项目明细</h3>
          <p class="office-hint">明细按项目名称和客户单位关联。勾选合同签约会影响签约统计。进展按发生日期更新阶段。</p>
          <div class="office-detail-rows"></div>` : ''}
      </div>`, () => {}, { drawer: true, readonly: true, canClose: () => !importing });
    const dialog = document.querySelector('.dialog');
    dialog.classList.add('office-drawer');
    const form = dialog.querySelector('form');
    const ui = selector => dialog.querySelector(selector);
    const footer = ui('.formfoot');
    const summary = ui('.draft-status');
    const cancel = ui('.cancel');
    cancel.textContent = '取消';
    ui('.eyebrow').remove();
    const apply = document.createElement('button');
    apply.type = 'button';
    apply.className = 'primary';
    apply.textContent = '确认导入';
    footer.append(apply);
    let source, header, columns, mapping, model = [];
    const signatures = detailImport.existingSignatures(data);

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
        updateDetails();
        updateSummary();
        return;
      }
      model = rows.map(sourceRow => ({
        number: sourceRow.number,
        values: Object.fromEntries(keys.map(key => {
          const value = sourceRow.values[mapping[key]];
          return [key, key === 'date' ? importDate(value, source.date1904) : clean(value)];
        })),
        mode: null,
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
        item.mode ??= item.error || duplicate || matches.length ? 'skip' : 'create';
        if (item.project && item.mode === 'create') item.mode = 'skip';
        if (!item.project && ['fill', 'update'].includes(item.mode)) item.mode = 'skip';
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

    function updateRows(focusRow) {
      evaluate();
      ui('.office-rows').innerHTML = model.map((item, i) => {
        const title = item.values.name || '未填写项目名称';
        const modes = item.project ? [['skip', '跳过'], ['fill', '仅补空字段'], ['update', '更新有值字段']] : [['skip', '跳过'], ['create', '新增项目']];
        return `<details class="office-row" data-row="${i}" ${i === focusRow ? 'open' : ''}>
          <summary><span><strong>${text(title)}</strong><small>第 ${item.number} 行 · ${text(item.values.unit || '未填写客户单位')}</small></span>
          <span class="office-status ${item.error ? 'office-invalid' : ''}">${text(item.error || (item.duplicate ? '文件内同名 · 只选一行' : item.project ? '已有项目' : '可新增'))}</span></summary>
          <div class="office-row-body">
            <label>导入方式<select data-mode>${modes.map(([value, label]) => option(value, label)).join('')}</select></label>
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
      updateDetails();
      updateSummary();
    }

    const selectedProjects = () => model.filter(item => item.mode !== 'skip' && !item.error);
    const selectedRecords = () => detailItems.filter(item => item.choice && !item.error);

    function updateDetails() {
      const host = ui('.office-detail-rows');
      if (!host) return;
      const targets = new Map(existing);
      for (const item of selectedProjects()) {
        if (!item.project) targets.set(pair(item.values.unit, item.values.name), [{ createdDate: item.values.date || today() }]);
      }
      const inherited = model.length === 1 ? model[0].values : null;
      const seen = new Set();
      for (const item of detailItems) {
        const name = item.name || (item.inherit ? inherited?.name : '');
        const unit = item.unit || (item.inherit ? inherited?.unit : '');
        item.targetKey = pair(unit, name);
        item.targetName = name;
        const matches = targets.get(item.targetKey) || [];
        item.target = matches.length === 1 ? matches[0] : null;
        item.error = '';
        try {
          item.record = detailImport.validate(item, item.target, today(), importStages, window.YunchengV3);
          const signature = detailImport.signature(item.type, item.record);
          const rowKey = JSON.stringify([item.targetKey, item.type, signature]);
          if (signatures.get(item.target.id + ':' + item.type)?.has(signature) || seen.has(rowKey)) {
            throw Error('已有相同记录，跳过');
          }
          seen.add(rowKey);
          item.choice ??= item.record.kind !== 'contract';
        } catch (error) {
          item.error = error.message;
        }
      }
      host.innerHTML = detailItems.map((item, index) => {
        const schema = detailImport.schemas[item.type];
        const label = item.values.title || item.values.name || schema.title;
        const description = Object.entries(schema.fields)
          .filter(([key]) => item.values[key])
          .map(([key, name]) => `${name}：${item.values[key]}`).join(' · ');
        return `<label class="office-detail-row">
          <input type="checkbox" data-detail-index="${index}" ${item.choice && !item.error ? 'checked' : ''} ${item.error ? 'disabled' : ''}>
          <span><strong>${text(label)}</strong><small>${text(schema.title)} · 第 ${item.row} 行 · ${text(item.targetName || '未关联项目')}</small>
          <small title="${text(description)}">${text(description.slice(0, 240))}</small>
          ${item.error ? `<small class="office-invalid">${text(item.error)}</small>` : ''}</span>
        </label>`;
      }).join('');
    }

    function updateSummary() {
      const chosen = selectedProjects();
      const records = selectedRecords();
      const creates = chosen.filter(item => item.mode === 'create').length;
      const amount = detailItems.length ? ` · 明细 ${records.length}/${detailItems.length}` : '';
      summary.textContent = `新增 ${creates} · 更新 ${chosen.length - creates} · 跳过 ${model.length - chosen.length}${amount}`;
      apply.disabled = !chosen.length && !records.length;
    }

    if (ui('.office-detail-rows')) {
      ui('.office-detail-rows').onchange = event => {
        if (!event.target.matches('[data-detail-index]')) return;
        detailItems[Number(event.target.dataset.detailIndex)].choice = event.target.checked;
        updateSummary();
      };
    }
    if (sources.length) {
      ui('[data-source]').onchange = setSource;
      ui('[data-header]').onchange = setHeader;
      ui('.office-mapping').onchange = event => {
        mapping[event.target.dataset.map] = Number(event.target.value);
        setRows();
      };
    }
    if (ui('.office-rows')) ui('.office-rows').oninput = event => {
      const element = event.target.closest('[data-row]');
      if (!element) return;
      const index = Number(element.dataset.row);
      const item = model[index];
      if (event.target.hasAttribute('data-mode')) {
        item.mode = event.target.value;
      } else if (event.target.dataset.value) {
        item.values[event.target.dataset.value] = clean(event.target.value);
      }
      evaluate();
      ui('.office-rows').querySelectorAll('[data-row]').forEach((row, i) => {
        const current = model[i];
        const mode = row.querySelector('[data-mode]');
        if (Boolean(mode.querySelector('option[value="fill"]')) !== Boolean(current.project)) {
          const options = current.project ? [['fill', '仅补空字段'], ['update', '更新有值字段']] : [['create', '新增项目']];
          mode.innerHTML = option('skip', '跳过') + options.map(([value, label]) => option(value, label)).join('');
        }
        mode.value = current.mode;
        const status = row.querySelector('.office-status');
        status.classList.toggle('office-invalid', Boolean(current.error));
        status.textContent = current.error || (current.duplicate ? '文件内同名 · 只选一行' : current.project ? '已有项目' : '可新增');
        row.querySelector('summary strong').textContent = current.values.name || '未填写项目名称';
        row.querySelector('summary small').textContent = `第 ${current.number} 行 · ${current.values.unit || '未填写客户单位'}`;
        row.querySelector('[data-value="date"]').disabled = Boolean(current.project);
        row.querySelectorAll('[data-old]').forEach(old => {
          old.hidden = !current.project;
          const key = old.dataset.old;
          old.textContent = '现有值 · ' + (current.project?.[key === 'date' ? 'createdDate' : key] || '空');
        });
      });
      updateDetails();
      updateSummary();
    };

    apply.onclick = async () => {
      if (importing || workspace.revision() !== revisionAtPreview) {
        ui('.formerror').textContent = '工作区有变更，请重新打开导入并确认预览。';
        return;
      }
      const chosen = selectedProjects();
      const records = selectedRecords();
      if (!chosen.length && !records.length) return;
      let attachment, stored = false;
      importing = true;
      for (const control of [...form.elements, ui('.close')]) control.disabled = true;
      apply.textContent = '正在导入…';
      ui('.formerror').textContent = '';
      try {
        const targets = [...chosen.map(item => item.project), ...records.map(item => item.target)];
        const needsAttachment = targets.some(project => !project?.files?.some(entry => !entry.deletedAt && entry.importDigest === file.digest));
        if (needsAttachment) {
          const result = await yantaiFiles.attachImport(file.token);
          if (!result.ok) throw Error(result.error);
          attachment = { ...result.value, importDigest: file.digest };
        }
        const ids = await workspace.commit(revisionAtPreview, note => {
          const ids = new Set();
          const newProjects = new Map();
          const link = project => {
            project.files ??= [];
            if (attachment && !project.files.some(entry => !entry.deletedAt && entry.importDigest === file.digest)) project.files.push({ ...attachment });
            ids.add(project.id);
          };
          const recordedAt = new Date().toISOString();
          for (const item of chosen) {
            const values = item.values;
            let project = item.project && data.projects.find(entry => entry.id === item.project.id);
            if (!project) {
              const date = values.date || today();
              const stage = values.stage || '需求调研';
              project = {
                id: id(), name: values.name, unit: values.unit, date, createdDate: date,
                owner: values.owner || '我', bu: values.bu || undefined, type: values.type, background: values.background, stage,
                quotes: [], competitors: [], events: [], files: [], archiveHistory: [], starred: false,
                stageHistory: [{ id: id(), date, stage, recordedAt, source: '资料库导入' }],
              };
              data.projects.unshift(project);
              newProjects.set(pair(project.unit, project.name), project);
            } else {
              for (const key of ['owner', 'bu', 'type', 'background']) {
                if (values[key] && (item.mode === 'update' || !clean(project[key]))) project[key] = values[key];
              }
              if (item.mode === 'update' && values.stage && values.stage !== project.stage) {
                (project.stageHistory ??= []).push({ id: id(), date: today(), stage: values.stage, recordedAt, source: '资料库导入' });
              }
            }
            link(project);
            note('资料库导入', project.id, file.name);
          }
          const ordered = [...records].sort((a,b) => a.record.date.localeCompare(b.record.date) ||
            (a.record.time || '').localeCompare(b.record.time || ''));
          for (const [index, item] of ordered.entries()) {
            const project = item.target.id ? getp(item.target.id) : newProjects.get(item.targetKey);
            detailImport.append(item, project, data, {
              id, note, recordedAt: new Date(Date.parse(recordedAt) + index + 1).toISOString(),
              today: today(), stageAt: window.YunchengV3.stageAt,
            });
            link(project);
          }
          return [...ids];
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
        if (sources.length) updateRows();
        else { updateDetails(); updateSummary(); }
      }
    };
    form.onsubmit = event => event.preventDefault();
    if (sources.length) {
      setSource();
      ui('[data-source]').focus();
    } else {
      updateDetails();
      updateSummary();
      apply.focus();
    }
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
