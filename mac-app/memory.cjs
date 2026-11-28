const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');

function localMemory(profile) {
  const runtime = path.join(os.homedir(), '.local', 'share', 'yantai-mem0');
  const legacyPython = process.platform === 'win32'
    ? path.join(runtime, 'Scripts', 'python.exe') : path.join(runtime, 'bin', 'python');
  const runtimeRoot = path.join(__dirname, '..');
  const bundledPython = path.join(runtimeRoot, 'mem0-runtime', ...(process.platform === 'win32' ? ['python.exe'] : ['bin', 'python3.12']));
  const python = fs.existsSync(bundledPython)
    ? bundledPython : legacyPython;
  const script = path.join(__dirname, 'mem0-local.py').replace(/app\.asar(?=[/\\])/, 'app.asar.unpacked');
  const disabled = path.join(profile, 'mem0.disabled');
  let queue = Promise.resolve();
  function invoke(request) {
    if (!fs.existsSync(python)) return Promise.reject(Error('本机 Mem0 环境未安装'));
    const work = () => new Promise((resolve, reject) => {
      const child = execFile(python, ['-I', '-B', script, path.join(profile, 'mem0')], {
        timeout: 12000, windowsHide: true,
      }, (error, stdout) => {
        if (error) return reject(Error('本机 Mem0 暂不可用'));
        try {
          const result = JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
          if (!result.ok) throw Error(result.error);
          resolve(result.value);
        } catch (failure) { reject(failure); }
      });
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify(request));
    });
    const pending = queue.then(work);
    queue = pending.catch(() => {});
    return pending;
  }
  function context({ stage, result, projectId }) {
    const stages = ['需求调研','方案交流','报价商务','招投标','已签约','交付实施','运维服务','暂停'];
    if (!stages.includes(stage) || !['','action','customer','internal'].includes(result)) throw Error('请选择有效的阶段和结果');
    if (projectId !== undefined && (typeof projectId !== 'string' || !projectId || projectId.length > 128)) throw Error('项目编号无效');
    return { stage, result, projectId };
  }
  return {
    state: () => ({ installed: fs.existsSync(python), enabled: !fs.existsSync(disabled) }),
    enable(value) {
      if (value === true) fs.rmSync(disabled, { force: true });
      else if (value === false) fs.writeFileSync(disabled, '', { mode: 0o600 });
      else throw Error('请设置有效的记忆开关');
    },
    rankPlan: (rows, feedback) => invoke({ op: 'rank-plan', rows, feedback }),
    list: () => invoke({ op: 'list' }),
    clear: () => invoke({ op: 'clear' }),
    remove(id) {
      if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw Error('记忆编号无效');
      return invoke({ op: 'remove', id });
    },
    read(value) {
      return !fs.existsSync(python) || fs.existsSync(disabled) ? {} : invoke({ op: 'read', ...context(value) });
    },
    readMany(values) {
      if (!Array.isArray(values) || values.length > 200) throw Error('跟进建议查询无效');
      return !fs.existsSync(python) || fs.existsSync(disabled)
        ? [] : invoke({ op: 'read-many', queries: values.map(context) });
    },
    write(value) {
      if (fs.existsSync(disabled)) throw Error('请先启用本机记忆');
      const action = typeof value.action === 'string' ? value.action.trim() : '';
      if (!action || action.length > 140) throw Error('请填写 140 字以内的通用跟进动作');
      return invoke({ op: 'write', ...context(value), action });
    },
  };
}
module.exports = { localMemory };
