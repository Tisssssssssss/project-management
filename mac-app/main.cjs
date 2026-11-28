const {app,BrowserWindow,Menu,dialog,shell,screen,ipcMain,Notification,Tray,powerMonitor,safeStorage}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const {startService, validate}=require('./service.cjs');
const {mailSettings,saveMailSettings}=require('./account-mail.cjs');
const {xlsx}=require('./xlsx.cjs');
const {reminderSettings}=require('./reminders.cjs');
const {localMemory}=require('./memory.cjs');
const {sessionResume}=require('./session-resume.cjs');
const {createFiles}=require('./files.cjs');
const { createBackup, inspectBackup, restoreBackup } = require('./workspace-backup.cjs');
const workPlan = require('./runtime/dist/work-plan.js');
app.setName('砚台泼墨');app.setPath('userData',path.join(app.getPath('appData'),'YantaiInk'));
const isMac = process.platform === 'darwin';
let service,win,closing=false,quitting=false,css,fileLinks,reminders,memory,resume,tray,reminderTimer,notice;
let notificationTarget;
const folder=app.getPath('userData'),prefsFile=path.join(folder,'window.json');
if(!app.requestSingleInstanceLock())app.quit();else{app.on('second-instance',()=>showWindow());app.whenReady().then(start).catch(fail)}
async function start(){
 fileLinks=createFiles(folder);
 reminders=reminderSettings(folder);
 memory=localMemory(folder);
 resume=sessionResume(folder,safeStorage);
 if (!isMac) app.setAppUserModelId('local.yantai.ink');
 installFileHandlers();
 css=fs.readFileSync(path.join(__dirname,'desktop.css'),'utf8');
 if (!isMac) css += '\n:root{--desktop-title-height:0px}body:before{display:none}';
 service=await startService({directory:path.join(folder,'data'),assets:path.join(__dirname,'runtime/dist'),accountDirectory:folder,unlockMailSecret:bytes=>safeStorage.decryptString(bytes),sessionResume:resume});
 const backups=path.join(folder,'backups');fs.mkdirSync(backups,{recursive:true,mode:0o700});await service.backup(path.join(backups,'startup-'+new Date().toISOString().replace(/[:.]/g,'-')+'.sqlite3'));const files=fs.readdirSync(backups).filter(f=>f.startsWith('startup-')).sort();for(const f of files.slice(0,-14))fs.unlinkSync(path.join(backups,f));
 Menu.setApplicationMenu(Menu.buildFromTemplate([
 {label:app.name,submenu:[{role:'about'},{type:'separator'},{label:'打开数据与备份目录',click:()=>{if(service.isUnlocked())shell.openPath(folder)}},{label:'退出登录',click:lockWorkspace},...(isMac?[{type:'separator'},{role:'hide'},{role:'hideOthers'},{role:'unhide'}]:[]),{type:'separator'},{role:'quit'}]},
 {label:'文件',submenu:[{label:'新建项目',accelerator:'CmdOrCtrl+N',click:()=>click('[data-action="new"]')},{label:'保存当前表单',accelerator:'CmdOrCtrl+S',click:()=>js("document.querySelector('.dialog form')?.requestSubmit()")},{label:'备份数据库…',click:backup},{label:'完整工作区备份…',click:backupWorkspace},{label:'从完整工作区备份恢复…',click:restoreWorkspace},{label:'检查旧保存版本…',click:reviewSnapshotRetention},{role:'close'}]},
 {label:'编辑',submenu:[{role:'undo'},{role:'redo'},{type:'separator'},{role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'},{label:'搜索项目',accelerator:'CmdOrCtrl+F',click:()=>js("document.querySelector('[aria-label=\"项目台账\"]')?.click();document.querySelector('#search')?.focus()")}]},
 {label:'显示',submenu:[{role:'reload'},{label:'标准比例',accelerator:'CmdOrCtrl+0',click:()=>win?.webContents.setZoomFactor(1)},{label:'放大',accelerator:'CmdOrCtrl+Plus',click:()=>zoom(.05)},{label:'缩小',accelerator:'CmdOrCtrl+-',click:()=>zoom(-.05)},{role:'togglefullscreen'}]},
 {label:'窗口',submenu:[{role:'minimize'},...(isMac?[{role:'zoom'},{role:'front'}]:[])]}
 ]));
 createWindow();
 tray = new Tray(path.join(__dirname, 'runtime/dist/brand-yantai', isMac ? 'trayTemplate.png' : 'tray.png'));
 tray.setToolTip('砚台泼墨');
 tray.setContextMenu(Menu.buildFromTemplate([
  { label: '打开砚台泼墨', click: showWindow },
  { label: '退出砚台泼墨', click: () => app.quit() },
 ]));
 tray.on('click', showWindow);
 reminderTimer = setInterval(checkReminders, 15000);
 powerMonitor.on('resume', checkReminders);
 checkReminders();
}
function showWindow() {
 if (!win && service) createWindow();
 if (!win) return;
 if (win.isMinimized()) win.restore();
 win.show();
 win.focus();
}

async function lockWorkspace() {
 if (!win || !service?.isUnlocked()) return;
 if (await win.webContents.executeJavaScript("Boolean(document.querySelector('.dialog form'))")) {
  dialog.showErrorBox('请先关闭编辑窗口', '保存或关闭正在编辑的表单后，再退出登录。');
  return;
 }
 try { service.lock(); }
 catch { dialog.showErrorBox('无法清除登录恢复记录', '请检查工作区目录权限后再试。'); }
 await win.loadURL(service.launch);
}

function checkReminders() {
 if (quitting || notice || !service || !Notification.isSupported()) return;
 const workspace = service.read().data;
 const due = reminders.due(workspace);
 const now = new Date();
 const planDay = workPlan.dayOf(now);
 const planCount = reminders.planDue(planDay, now)
  ? workPlan.plan(workspace, planDay).filter(row => row.kind === 'suggestion').length : 0;
 if (!due.length && !planCount) return;
 const target = due.length === 1 ? due[0] : null;
 try {
  const notification = new Notification({
   title: '砚台泼墨 · 今日工作',
   body: planCount ? `有 ${planCount} 项计划待确认${due.length ? `，另有 ${due.length} 项到期待办` : ''}。打开 App 查看。` : target ? '有一项待办需要跟进，打开 App 查看。' : `有 ${due.length} 项待办已到期，打开 App 查看。`,
  });
  notice = notification;
  notification.on('click', () => {
   notificationTarget = planCount ? 'work-plan' : target?.id || '';
   showWindow();
   if (service.isUnlocked()) navigateReminder();
  });
  notification.once('show', () => {
   try { reminders.sent(due, workspace, planCount ? planDay : undefined); }
   catch (error) { console.error('无法保存提醒记录', error.message); }
  });
  notification.once('failed', () => { notice = null; });
  notification.once('close', () => { notice = null; });
  notification.show();
  setTimeout(() => { if (notice === notification) notice = null; }, 60000).unref();
 } catch (error) {
  notice = null;
  console.error('系统通知失败', error.message);
 }
}

function navigateReminder() {
 if (!win || notificationTarget === undefined) return;
 const target = notificationTarget;
 win.webContents.executeJavaScript(`window.YantaiToday?.open(${JSON.stringify(target)}) === true`)
  .then(opened => { if (opened && notificationTarget === target) notificationTarget = undefined; })
  .catch(() => {});
}

function js(code){if(!service?.isUnlocked())return;return win?.webContents.executeJavaScript(code).catch(()=>{})}function click(selector){return js(`document.querySelector(${JSON.stringify(selector)})?.click()`)}function zoom(delta){win?.webContents.setZoomFactor(Math.max(.85,Math.min(1.2,win.webContents.getZoomFactor()+delta)))}
function createWindow(){const area=screen.getPrimaryDisplay().workArea;let pref={};try{pref=JSON.parse(fs.readFileSync(prefsFile,'utf8'))}catch{}const width=Math.min(pref.width||1380,area.width-48),height=Math.min(pref.height||860,area.height-40);
 win=new BrowserWindow({width,height,minWidth:1024,minHeight:620,title:'砚台泼墨',...(isMac?{titleBarStyle:'hiddenInset',trafficLightPosition:{x:16,y:12}}:{}),backgroundColor:'#eef3f8',show:false,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,partition:'persist:yantai-formal',preload:path.join(__dirname,'preload.cjs')}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',(e,url)=>{if(new URL(url).origin!==service.origin)e.preventDefault()});win.webContents.session.setPermissionRequestHandler((_wc,_p,cb)=>cb(false));
 const downloads = win.webContents.session;
 const handleDownload = (_event, item, source) => {
  if (source !== win?.webContents) return;
  item.setSaveDialogOptions({ defaultPath: path.join(app.getPath('downloads'), path.basename(item.getFilename())) });
  item.once('done', (_done, state) => {
   if (state === 'interrupted') dialog.showErrorBox('文件保存失败', '请检查保存位置的权限和可用空间后重试。');
  });
 };
 downloads.on('will-download', handleDownload);
 win.once('closed', () => downloads.off('will-download', handleDownload));
 win.webContents.on('did-finish-load',()=>{win.webContents.insertCSS(css);win.webContents.setZoomFactor(pref.zoom||1)});win.once('ready-to-show',()=>{win.show();win.focus()});win.on('close',event=>{if(!quitting){event.preventDefault();win.hide();return}const b=win.getNormalBounds();fs.writeFileSync(prefsFile,JSON.stringify({width:b.width,height:b.height,zoom:win.webContents.getZoomFactor()}),{mode:0o600})});win.on('closed',()=>{win=null});win.loadURL(service.launch);
}
async function backup(){if(!service.isUnlocked())return;const r=await dialog.showSaveDialog(win,{defaultPath:'砚台泼墨备份-'+new Date().toISOString().slice(0,10)+'.sqlite3'});if(r.canceled)return;try{await service.backup(r.filePath);dialog.showMessageBox(win,{message:'数据库备份完成'})}catch(e){dialog.showErrorBox('备份失败',e.message)}}
async function backupWorkspace() {
 if (!service.isUnlocked()) return;
 try {
  const options = await dialog.showMessageBox(win, {
   type: 'question', message: '创建完整工作区备份', detail: '附件原件只有勾选后才会复制到备份目录。',
   checkboxLabel: '包含附件原件', checkboxChecked: false,
   buttons: ['选择保存位置', '取消'], cancelId: 1
  });
  if (options.response !== 0) return;
  const destination = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  if (destination.canceled) return;
  const result = await createBackup({ parent: destination.filePaths[0], service, files: fileLinks,
   includeOriginals: options.checkboxChecked });
  await dialog.showMessageBox(win, { message: '工作区备份完成', detail:
   result.folder + (options.checkboxChecked ? `\n已复制 ${result.originals} 个原件，${result.missing} 个关联无法复制。` : '\n本次备份未复制附件原件。') });
 } catch (error) {
  dialog.showErrorBox('工作区备份失败', error.message);
 }
}

async function restoreWorkspace({ chooseFormat = false } = {}) {
 if (!service.isUnlocked()) return;
 try {
  if (await win.webContents.executeJavaScript("Boolean(document.querySelector('.dialog form'))")) {
   throw Error('请先保存或关闭当前编辑窗口');
  }
  let legacy = false;
  if (chooseFormat) {
   const format = await dialog.showMessageBox(win, {
    type: 'question', message: '选择要恢复的备份格式',
    buttons: ['完整备份文件夹', '旧版 JSON 文件', '取消'], cancelId: 2,
   });
   if (format.response === 2) return;
   legacy = format.response === 1;
  }
  const selection = await dialog.showOpenDialog(win, legacy
   ? { title: '选择旧版 JSON 备份', properties: ['openFile'], filters: [{ name: 'JSON 备份', extensions: ['json'] }] }
   : { title: '选择包含 manifest.json 的完整备份文件夹', properties: ['openDirectory'] });
  if (selection.canceled) return;
  let candidate;
  if (legacy) {
   const file = selection.filePaths[0];
   if ((await fs.promises.stat(file)).size > 12 * 1024 * 1024) throw Error('JSON 备份超过 12 MB');
   const content = JSON.parse(await fs.promises.readFile(file, 'utf8'));
   const snapshot = content.data || content;
   validate(snapshot);
   if (!Array.isArray(snapshot.audit) || snapshot.projects.some(project => !Array.isArray(project.stageHistory))) {
    throw Error('旧版备份字段不完整');
   }
   candidate = { data: snapshot, files: new Map() };
  } else {
   try {
    candidate = await inspectBackup(selection.filePaths[0]);
   } catch (error) {
    if (error.code === 'ENOENT') throw Error('请选择刚导出的完整备份文件夹，文件夹应包含 manifest.json 和 workspace.sqlite3。');
    throw error;
   }
  }
  const { revision } = service.read();
  const approval = await dialog.showMessageBox(win, {
   type: 'warning', message: '用备份替换当前工作区？',
   detail: `${candidate.data.projects.length} 个项目，${candidate.data.tasks.length} 项待办，${candidate.files.size} 个可恢复的附件原件。其余附件若找不到原件，需要重新关联。系统会保留恢复前的数据库副本。`,
   buttons: ['取消', '恢复'], defaultId: 0, cancelId: 0
  });
  if (approval.response !== 1) return;
  const recovery = await fs.promises.mkdtemp(path.join(folder, 'backups', 'before-restore-'));
  await service.backup(path.join(recovery, 'workspace.sqlite3'));
  await restoreBackup({ candidate, profile: folder, service, files: fileLinks, expectedRevision: revision });
  await win.loadURL(service.launch);
  await dialog.showMessageBox(win, { message: '工作区恢复完成', detail: '恢复前备份：' + recovery });
 } catch (error) {
  dialog.showErrorBox('工作区恢复失败', error.message);
 }
}

let reviewingSnapshots = false;
async function reviewSnapshotRetention() {
 if (reviewingSnapshots || !service.isUnlocked()) return;
 reviewingSnapshots = true;
 try {
  const plan = service.snapshotRetention();
  const action = await dialog.showMessageBox(win, {
   type: 'question',
   message: '工作区保存版本',
   detail: `保留最近 50 个版本，以及更早的最多 12 个月份各一个版本。\n\n本次保留 ${plan.keep} 个版本，可清理 ${plan.discard.length} 个旧版本。项目进展、台账和待办仍保存在当前版本中。`,
   buttons: plan.discard.length ? ['取消', '创建备份并清理'] : ['关闭'],
   defaultId: 0, cancelId: 0
  });
  if (!plan.discard.length || action.response !== 1) return;

  const recovery = await fs.promises.mkdtemp(path.join(folder, 'backups', 'before-prune-'));
  const snapshot = await createBackup({ parent: recovery, service, files: fileLinks, includeOriginals: false });
  const removed = service.pruneSnapshots(plan);
  let compacted = true;
  try {
   await new Promise(resolve => setImmediate(resolve));
   service.compactSnapshots();
  } catch {
   compacted = false;
  }
  await dialog.showMessageBox(win, {
   message: `已清理 ${removed} 个旧保存版本`,
   detail: `清理前备份：${snapshot.folder}` +
    (compacted ? '' : '\n本次未完成磁盘压缩，SQLite 会继续复用已释放的空间。')
  });
 } catch (error) {
  dialog.showErrorBox('保存版本维护未完成', error.message);
 } finally {
  reviewingSnapshots = false;
 }
}

function fail(e){dialog.showErrorBox('启动失败',e.message+'\n原网页程序及备份保持不变。');app.quit()}
app.on('activate',()=>{if(service)showWindow()});
app.on('before-quit',e=>{
 quitting=true;
 clearInterval(reminderTimer);
 if(service&&!closing){e.preventDefault();closing=true;service.close().finally(()=>app.quit())}
});

function installFileHandlers(){
 const secure=(event)=>{if(!service?.isUnlocked()||!win||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame||new URL(event.senderFrame.url).origin!==service.origin)throw Error('文件操作来源无效');};
 const result=fn=>async(event,arg)=>{try{secure(event);return {ok:true,value:await fn(arg)}}catch(e){return {ok:false,error:e.message}}};
 ipcMain.handle('session-resume:get', result(() => resume.state()));
 ipcMain.handle('session-resume:set', result(enabled => {
  resume.update(enabled);
  if (enabled) service.enableResume();
  return resume.state();
 }));
 ipcMain.handle('memory:state', result(() => memory.state()));
 ipcMain.handle('memory:enable', result(value => memory.enable(value)));
 ipcMain.handle('memory:list', result(() => memory.list()));
 ipcMain.handle('memory:read', result(value => memory.read(value)));
 ipcMain.handle('memory:read-many', result(values => memory.readMany(values)));
 ipcMain.handle('memory:write', result(value => memory.write(value)));
 ipcMain.handle('memory:clear', result(() => memory.clear()));
 ipcMain.handle('memory:learn', result(async ({ suggestionId, taskId }) => {
  if (!memory.state().enabled || !memory.state().installed) return;
  const { data } = service.read();
  const suggested = data.nextSuggestions?.find(item => item.id === suggestionId && item.status === 'confirmed');
  const task = data.tasks.find(item => item.id === taskId);
  if (!suggested || !task || task.sourceEvent !== suggested.sourceEvent || task.pid !== suggested.pid) {
   throw Error('待办尚未确认');
  }
  await memory.write({ stage: suggested.stage, result: suggested.result, projectId: task.pid, action: task.title });
 }));
 ipcMain.handle('memory:learn-plan', result(async ({ key, taskId }) => {
  const state = memory.state();
  if (!state.enabled || !state.installed) return;
  const { data } = service.read();
  const entry = data.workPlanDecisions?.[key];
  const task = data.tasks.find(item => item.id === taskId);
  if (!task || !entry || entry.kind !== 'accept' || entry.taskId !== taskId ||
      JSON.parse(key)[0] !== task.pid) throw Error('待办尚未确认');
  await memory.write({ stage: entry.stage, result: entry.result, projectId: task.pid, action: task.title });
 }));
 ipcMain.handle('work-plan:rank', result(async () => {
  const state = memory.state();
  if (!state.enabled || !state.installed) return [];
  const { data } = service.read();
  const tomorrow = workPlan.plusDay(workPlan.dayOf(new Date()));
  const rows = workPlan.plan(data, tomorrow).filter(row => row.key).slice(0, 200);
  if (!rows.length) return [];
  const feedback = Object.values(data.workPlanDecisions || {})
   .filter(entry => entry && ['accept', 'skip'].includes(entry.kind) && typeof entry.actionId === 'string' &&
    entry.actionId.length <= 140 && typeof entry.accepted === 'boolean' && typeof entry.recordedAt === 'string')
   .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt))
   .slice(-400);
  if (feedback.length < 3) return [];
  const ranked = await memory.rankPlan(rows.map(({ stage, result, options }) => ({ stage, result, options })), feedback);
  return ranked.map(({choice}, index) => ({ key: rows[index].key, action: rows[index].options[choice] }));
 }));
 ipcMain.handle('memory:delete', result(id => memory.remove(id)));
 ipcMain.handle('mail:settings', result(() => mailSettings(folder)));
 let savingMail = false;
 ipcMain.handle('mail:save', result(async config => {
  if (savingMail) throw Error('正在验证邮件服务');
  if (!safeStorage.isEncryptionAvailable()) throw Error('系统凭据保护不可用，未保存授权码');
  savingMail = true;
  try {
   await saveMailSettings(folder, config, text => safeStorage.encryptString(text));
   await service.reloadMail();
  } finally { savingMail = false; }
 }));
 ipcMain.handle('reminders:get', result(() => ({ ...reminders.value, supported: Notification.isSupported() })));
 ipcMain.handle('reminders:set', result(settings => reminders.update(settings)));
 ipcMain.handle('workspace:ready', result(() => navigateReminder()));
 ipcMain.handle('workspace:lock', result(() => { setImmediate(() => lockWorkspace().catch(fail)); }));
 const limit = 10 * 1024 * 1024;
 async function saveDocument(bytes, name, extension, label) {
  const destination = await dialog.showSaveDialog(win, {
   title: '保存' + label,
   defaultPath: path.join(app.getPath('downloads'), name),
   filters: [{ name: label, extensions: [extension] }],
  });
  if (destination.canceled) return null;
  await fs.promises.writeFile(destination.filePath, bytes);
  return destination.filePath;
 }
 ipcMain.handle('files:save-template', result(async format => {
  if (!['xlsx', 'docx'].includes(format)) throw Error('模板格式无效');
  const label = format === 'xlsx' ? 'Excel 导入模板' : 'Word 导入模板';
  const bytes = await fs.promises.readFile(path.join(__dirname, 'runtime/dist/office-templates', 'project-import.' + format));
  return saveDocument(bytes, '砚台泼墨-' + label + '.' + format, format, label);
 }));
 ipcMain.handle('files:save-project-excel', result(rows =>
  saveDocument(xlsx(rows), '项目台账_' + new Date().toLocaleDateString('sv-SE') + '.xlsx', 'xlsx', '项目台账 Excel')
 ));
 let workspaceOperation = false;
 ipcMain.handle('workspace:backup-action', result(async operation => {
  if (!['backup', 'restore'].includes(operation)) throw Error('备份操作无效');
  if (workspaceOperation) throw Error('正在处理另一项备份操作');
  workspaceOperation = true;
  try {
   if (operation === 'backup') await backupWorkspace();
   else await restoreWorkspace({ chooseFormat: true });
  } finally {
   workspaceOperation = false;
  }
 }));
 let pendingImport;
 let pickingImport = false;
 async function readOffice(filename) {
  const handle = await fs.promises.open(filename, 'r');
  try {
   const stat = await handle.stat();
   if (!stat.isFile() || stat.size > limit) throw Error('请选择 10 MB 以内的 Excel 或 Word 文件');
   const buffer = Buffer.alloc(stat.size + 1);
   let offset = 0;
   while (offset < buffer.length) {
    const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, null);
    if (!bytesRead) break;
    offset += bytesRead;
   }
   if (offset !== stat.size) throw Error('文件正在变更，请重新选择');
   return buffer.subarray(0, offset);
  } finally {
   await handle.close();
  }
 }
 ipcMain.handle('files:pick-import', result(async () => {
  if (pickingImport) throw Error('文件选择窗口已经打开');
  pickingImport = true;
  try {
   const choice = await dialog.showOpenDialog(win, {
    title: '导入 Excel 或 Word', properties: ['openFile'],
    filters: [{ name: 'Excel / Word', extensions: ['xlsx', 'docx'] }],
   });
   if (choice.canceled) return null;
   const filename = await fs.promises.realpath(choice.filePaths[0]);
   if (!/\.(xlsx|docx)$/i.test(filename)) throw Error('请选择 .xlsx 或 .docx 文件');
   const bytes = await readOffice(filename);
   const digest = createHash('sha256').update(bytes).digest('hex');
   pendingImport = { filename, token: randomUUID(), digest };
   return { name: path.basename(filename), bytes, digest, token: pendingImport.token };
  } finally {
   pickingImport = false;
  }
 }));
 ipcMain.handle('files:attach-import', result(async token => {
  const pending = pendingImport;
  if (!pending || pending.token !== token) throw Error('导入已过期，请重新选择文件');
  const bytes = await readOffice(pending.filename);
  if (pendingImport !== pending || createHash('sha256').update(bytes).digest('hex') !== pending.digest) {
   throw Error('文件已变更，请重新选择文件');
  }
  pending.link ??= fileLinks.register(pending.filename);
  return pending.link;
 }));
 ipcMain.handle('files:discard-import', result(token => {
  if (pendingImport?.token === token && pendingImport.link) {
   fileLinks.unregister(pendingImport.link.fileId);
   delete pendingImport.link;
  }
 }));
 ipcMain.handle('files:pick',result(async()=>{const r=await dialog.showOpenDialog(win,{title:'添加项目资料',properties:['openFile','multiSelections'],filters:[{name:'文档、表格和图片',extensions:['pdf','xls','xlsx','csv','doc','docx','ppt','pptx','txt','md','rtf','png','jpg','jpeg','gif','webp','heic','numbers','pages','key']}]});return r.canceled?[]:r.filePaths.map(f=>fileLinks.register(f))}));
 ipcMain.handle('files:link',result(async(name)=>{const r=await dialog.showOpenDialog(win,{title:'关联原文件：'+String(name).slice(0,160),properties:['openFile']});if(r.canceled)return null;return fileLinks.register(r.filePaths[0])}));
 ipcMain.handle('files:open',result(async(fileId)=>{const filename=fileLinks.resolve(fileId),error=await shell.openPath(filename);if(error)throw Error(error);return true}));
}
