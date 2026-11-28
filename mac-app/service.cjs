const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {DatabaseSync,backup}=require('node:sqlite');
const {xlsx}=require('./xlsx.cjs');
const {localAccount}=require('./local-account.cjs');
const {accountMail}=require('./account-mail.cjs');
const {accountCaptcha}=require('./account-captcha.cjs');
function validate(d){if(!d||d.schemaVersion!==3||!Array.isArray(d.projects)||!Array.isArray(d.tasks)||!Array.isArray(d.ledger))throw Error('工作空间格式无效');const ids=new Set;for(const p of d.projects){if(!p.id||!p.name?.trim()||!p.unit?.trim()||ids.has(p.id)||!Array.isArray(p.events))throw Error('项目数据无效');ids.add(p.id)}for(const r of d.ledger)if(!ids.has(r.pid)||!Number.isSafeInteger(r.cents)||r.cents<0)throw Error('金额记录无效');for(const t of d.tasks)if(t.pid&&!ids.has(t.pid))throw Error('待办关联无效');}
async function startService({directory,assets,accountDirectory,sendAccountCode,unlockMailSecret,sessionResume}){
 const captcha = accountDirectory ? accountCaptcha() : null;
 const account = accountDirectory ? await localAccount(accountDirectory, sendAccountCode ?? await accountMail(accountDirectory, unlockMailSecret), sessionResume) : null;
 fs.mkdirSync(directory,{recursive:true,mode:0o700});const dbPath=path.join(directory,'workspace.sqlite3'),db=new DatabaseSync(dbPath);db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS snapshots (revision INTEGER PRIMARY KEY, created TEXT DEFAULT CURRENT_TIMESTAMP, payload TEXT NOT NULL)');
 const read=()=>{const row=db.prepare('SELECT revision,payload FROM snapshots ORDER BY revision DESC LIMIT 1').get();return {revision:row?.revision||0,data:row?JSON.parse(row.payload):{schemaVersion:3,modelVersion:3,projects:[],ledger:[],tasks:[],finance:[],audit:[]}}};
 function replace(data, revision) {
  validate(data);
  db.exec('BEGIN IMMEDIATE');
  try {
   const current = read();
   if (revision !== current.revision) {
    const error = Error('工作空间已更新，请重新确认后再操作');
    error.code = 'REVISION_CONFLICT';
    throw error;
   }
   db.prepare('INSERT INTO snapshots(revision,payload) VALUES (?,?)').run(revision + 1, JSON.stringify(data));
   db.exec('COMMIT');
   return revision + 1;
  } catch (error) {
   if (db.isTransaction) db.exec('ROLLBACK');
   throw error;
  }
 }
 // Save the latest 50 revisions, plus the newest revision from each of 12 older months.
 // Historical project records remain inside each kept snapshot.
 function snapshotRetention() {
  const rows = db.prepare('SELECT revision, created FROM snapshots ORDER BY revision DESC').all();
  const months = new Set();
  const discard = [];
  for (const { revision, created } of rows.slice(50)) {
   const month = created?.slice(0, 7);
   if (!months.has(month) && months.size < 12) {
    months.add(month);
   } else {
    discard.push(revision);
   }
  }
  return { latest: rows[0]?.revision || 0, keep: rows.length - discard.length, discard };
 }
 function pruneSnapshots(expected) {
  db.exec('BEGIN IMMEDIATE');
  try {
   const current = snapshotRetention();
   if (current.latest !== expected.latest || current.keep !== expected.keep ||
       current.discard.length !== expected.discard.length ||
       current.discard.some((revision, index) => revision !== expected.discard[index])) {
    throw Error('保存版本已有变化，请重新预览');
   }
   if (current.discard.length) {
    validate(read().data); // Verify the latest payload can still be read before deleting earlier snapshots.
    const remove = db.prepare('DELETE FROM snapshots WHERE revision = ?');
    for (const revision of current.discard) remove.run(revision);
   }
   db.exec('COMMIT');
   return current.discard.length;
  } catch (error) {
   if (db.isTransaction) db.exec('ROLLBACK');
   throw error;
  }
 }
 function compactSnapshots() {
  db.exec('PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE)');
 }
 const token=crypto.randomBytes(32).toString('hex');let origin;
 const server=http.createServer(async(req,res)=>{
  const json=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj))};
  try{
   if(req.headers.host!==new URL(origin).host)return json(403,{error:'来源无效'});
   const u=new URL(req.url,origin);
   if(u.pathname==='/launch'&&u.searchParams.get('key')===token){
    const activeSession = account?.launchSession();
    const cookies = [`yantai_session=${token}; HttpOnly; SameSite=Strict; Path=/`];
    if (activeSession) cookies.push(`yantai_account=${activeSession}; HttpOnly; SameSite=Strict; Path=/`);
    res.writeHead(302,{'Set-Cookie':cookies,'Location':account && !activeSession ? '/desktop-login.html' : '/workspace.html?desktop=app','Cache-Control':'no-store'});
    return res.end();
   }
   if(!req.headers.cookie?.split(';').some(c=>c.trim()===`yantai_session=${token}`))return json(403,{error:'请从砚台泼墨 App 打开'});
   if(req.headers.origin&&req.headers.origin!==origin)return json(403,{error:'来源不匹配'});
   if (account) {
    const cookie = req.headers.cookie.split(';').map(value => value.trim()).find(value => value.startsWith('yantai_account='));
    const authenticated = account.matches(cookie?.slice('yantai_account='.length));
    if (req.method === 'GET' && u.pathname === '/api/account') return json(200, { configured: account.configured, authenticated, mailReady: account.mailReady, emailBound: authenticated && account.emailBound });
    if (req.method === 'POST' && ['/api/account/login','/api/account/register','/api/account/captcha','/api/account/logout','/api/account/code','/api/account/bind','/api/account/reset'].includes(u.pathname)) {
     if (req.headers.origin !== origin) return json(403, { error: '来源不匹配' });
     if (u.pathname.endsWith('/logout')) {
      account.lock();
      res.setHeader('Set-Cookie', 'yantai_account=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
      return json(200, { ok: true });
     }
     const chunks = [];
     let size = 0;
     for await (const chunk of req) {
      size += chunk.length;
      if (size > 4096) return json(413, { error: '登录请求太长' });
      chunks.push(chunk);
     }
     const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
     if (u.pathname.endsWith('/captcha')) return json(200, captcha.issue(input.purpose));
     if (u.pathname.endsWith('/code')) {
      await account.requestCode(input, authenticated);
      return json(200, { ok: true });
     }
     if (u.pathname.endsWith('/bind')) {
      await account.bind(input, authenticated);
      return json(200, { ok: true });
     }
     if (u.pathname.endsWith('/reset')) {
      await account.reset(input);
      res.setHeader('Set-Cookie', 'yantai_account=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
      return json(200, { ok: true });
     }
     const purpose = u.pathname.endsWith('/register') ? 'register' : 'login';
     captcha.consume(purpose, input.captchaId, input.captcha);
     const session = purpose === 'register' ? await account.register(input) : await account.login(input);
     res.setHeader('Set-Cookie', 'yantai_account=' + session + '; HttpOnly; SameSite=Strict; Path=/');
     return json(200, { ok: true });
    }
    if (!authenticated && u.pathname !== '/desktop-login.html' && !['/desktop-login.js','/desktop-login.css','/brand-yantai/mark.svg'].includes(u.pathname)) {
     if (u.pathname === '/workspace.html') {
      res.writeHead(302, { Location: '/desktop-login.html', 'Cache-Control': 'no-store' });
      return res.end();
     }
     return json(401, { error: '请先登录工作区' });
    }
   }
   if(req.method==='GET'&&u.pathname==='/api/health')return json(200,{ok:true,storage:'SQLite'});
   if(req.method==='GET'&&u.pathname==='/api/workspace')return json(200,read());
   if(req.method==='POST'&&['/api/workspace','/api/export-xlsx'].includes(u.pathname)){
    const chunks=[];let length=0;for await(const b of req){length+=b.length;if(length>12*1024*1024)return json(413,{error:'数据超过12MB'});chunks.push(b)}let input;try{input=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{return json(400,{error:'JSON格式无效'})}
    if(u.pathname==='/api/export-xlsx'){const bytes=xlsx(input.rows);res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent('项目台账.xlsx'),'Cache-Control':'no-store'});return res.end(bytes)}
    try { return json(200,{revision:replace(input.data,input.revision)}); }
    catch(error) { if(error.code==='REVISION_CONFLICT')return json(409,{error:error.message});throw error; }
   }
   if(req.method!=='GET')return json(404,{error:'接口不存在'});
   const relative=decodeURIComponent(u.pathname).replace(/^\/+/,''),file=path.resolve(assets,relative||'workspace.html');if(!file.startsWith(path.resolve(assets)+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return json(404,{error:'文件不存在'});
   const types={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});fs.createReadStream(file).pipe(res);
  }catch(e){json(400,{error:e.message||'操作失败'})}
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});origin=`http://127.0.0.1:${server.address().port}`;
 return {origin,async reloadMail(){if(account)account.setMail(await accountMail(accountDirectory,unlockMailSecret))},isUnlocked:()=>!account||account.unlocked,lock:()=>account?.lock(),enableResume:()=>account?.enableResume(),launch:origin+'/launch?key='+token,read,replace,snapshotRetention,pruneSnapshots,compactSnapshots,dbPath,async backup(file){await backup(db,file)},async close(){await new Promise(r=>server.close(r));db.close()}};
}
module.exports={startService,validate};
