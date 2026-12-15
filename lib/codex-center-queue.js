'use strict';

const PRIORITY = Object.freeze({ urgent: 0, high: 1, normal: 2, low: 3 });

function readyTasks(tasks = [], reservations = []) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const reserved = new Set(reservations.filter(value => ['active', 'needs-review'].includes(value.status))
    .map(value => value.taskId).filter(Boolean));
  return tasks.filter(task => ['ready', 'queued'].includes(task.status) && !reserved.has(task.id) &&
    (task.dependsOn || []).every(id => byId.get(id)?.status === 'done'))
    .slice().sort((left, right) => (PRIORITY[left.priority] ?? 9) - (PRIORITY[right.priority] ?? 9) ||
      String(left.createdAt || '').localeCompare(String(right.createdAt || '')) || left.id.localeCompare(right.id));
}

class QuireAdapter {
  constructor({ mode = 'disabled' } = {}) { this.mode = mode; }
  async listTasks() { throw new Error('QUIRE_ADAPTER_NOT_CONFIGURED'); }
  async getTask() { throw new Error('QUIRE_ADAPTER_NOT_CONFIGURED'); }
  async updateTaskStatus() { throw new Error('QUIRE_ADAPTER_NOT_CONFIGURED'); }
}

class SimulationQuireAdapter extends QuireAdapter {
  constructor({ tasks = [] } = {}) { super({ mode: 'simulation' }); this.tasks = structuredClone(tasks); this.events = []; }
  async listTasks() { return structuredClone(this.tasks); }
  async getTask(id) { return structuredClone(this.tasks.find(task => task.id === id) || null); }
  async updateTaskStatus(id, status) {
    const task = this.tasks.find(item => item.id === id);
    if (!task) throw new Error('SIMULATION_TASK_NOT_FOUND');
    const previous = task.status;
    task.status = status;
    this.events.push({ taskId: id, previous, status, simulated: true, at: new Date().toISOString() });
    return { task: structuredClone(task), simulated: true };
  }
  async listReadyTasks() { return readyTasks(this.tasks, []); }
}

function createQuireAdapter(configuration = {}) {
  if (configuration.mode === 'simulation') return new SimulationQuireAdapter(configuration);
  return new QuireAdapter({ mode: 'disabled' });
}

module.exports = { PRIORITY, readyTasks, QuireAdapter, SimulationQuireAdapter, createQuireAdapter };
