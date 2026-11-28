const fs = require('node:fs');
const path = require('node:path');

function reminderSettings(directory) {
  const file = path.join(directory, 'reminders.json');
  const defaults = { enabled: true, time: '09:00', sent: {} };
  let settings = defaults;
  try {
    settings = { ...defaults, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const save = () => {
    const temporary = file + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(settings), { mode: 0o600 });
    fs.renameSync(temporary, file);
  };
  return {
    get value() { return { enabled: settings.enabled, time: settings.time }; },
    update({ enabled, time }) {
      if (typeof enabled !== 'boolean' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw Error('请填写有效的提醒时间');
      settings = { ...settings, enabled, time };
      save();
    },
    due(workspace, now = new Date()) {
      if (!settings.enabled) return [];
      const day = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const time = now.toTimeString().slice(0, 5);
      const projects = new Map(workspace.projects.map(project => [project.id, project]));
      return workspace.tasks.filter(task => !task.done && task.state !== 'done' &&
        (!task.pid || (projects.has(task.pid) && !projects.get(task.pid).archived)) &&
        /^\d{4}-\d{2}-\d{2}$/.test(task.date) &&
        (task.date < day || (task.date === day && time >= settings.time)) &&
        settings.sent[task.id] !== task.date);
    },
    planDue(day, now = new Date()) {
      return settings.enabled && now.toTimeString().slice(0, 5) >= settings.time && settings.planSentDay !== day;
    },
    sent(tasks, workspace, planDay) {
      const active = new Set(workspace.tasks.filter(task => !task.done).map(task => task.id));
      settings.sent = Object.fromEntries(Object.entries(settings.sent).filter(([key]) => active.has(key)));
      for (const task of tasks) settings.sent[task.id] = task.date;
      if (planDay) settings.planSentDay = planDay;
      save();
    },
  };
}
module.exports = { reminderSettings };
