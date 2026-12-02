import type { Runtime, Store } from '../shared/contracts';
import type { RuntimeState } from './runtime/state';
import { createExecutions } from './runtime/execution';
import { createLifecycle } from './runtime/lifecycle';
import { createSession } from './runtime/session';
import { createScheduler } from './runtime/scheduler';
import { createControls } from './runtime/controls';

export { inspectWorkspaceHandoff } from './runtime/git';
export { eligible } from './runtime/scheduler';
export { parseResult } from './runtime/session';
export { assertAutonomyAuthority, safeIncompleteVerificationRecovery } from './runtime/lifecycle';

/** Compose the runtime's jobs around one shared state; each job lives in `server/runtime/`. */
export async function createRuntime(store: Store): Promise<Runtime> {
  if (process.platform !== 'linux') throw new Error('Safe process recovery currently requires Linux /proc identity support');
  const state: RuntimeState = { store, executions: new Map(), controls: new Map(), closed: false, wake: () => scheduler.wake() };
  const exec = createExecutions(state);
  const lifecycle = createLifecycle(state, exec, (...args) => session.launch(...args));
  const session = createSession(state, exec, lifecycle);
  const scheduler = createScheduler(state, exec, lifecycle, session);
  const { control, answer } = createControls(state, exec, lifecycle, session);

  const periodic = setInterval(() => scheduler.wake(), 15_000);
  await scheduler.recover();
  scheduler.wake();
  return {
    wake: scheduler.wake, reconcile: scheduler.reconcile, control, answer,
    async close() {
      state.closed = true;
      clearInterval(periodic);
      await scheduler.close();
      await Promise.all([...state.executions.values()].map(execution => exec.stop(execution, 'interrupted', 'Backend shut down; review partial work before explicit retry')));
      await Promise.all(state.controls.values());
    },
  };
}
