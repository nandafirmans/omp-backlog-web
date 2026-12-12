import { expect, test } from 'bun:test';
import type { Snapshot, Ticket } from '../../../shared/contracts';
import { taskList } from './taskList';

function tasks(): Snapshot {
  const ticket: Ticket = { repoId: 'p', id: 'T001', title: 'First', status: 'needs_review', revision: 'a', approvedRevision: null, markdown: '', attachments: [], criteria: ['Pass'], order: 1, error: null, removed: false, dependencies: [], runId: null };
  return {
    repos: [{ id: 'p', name: 'Project', path: '/project', git: true, mode: 'automatic', lastStarted: 0 }],
    tickets: [ticket, { ...ticket, id: 'T002', dependencies: [ticket.id], status: 'draft', order: 2 }], runs: [],
    settings: { executable: 'fixture', model: '', roots: [], paused: false, tokenBudget: null, timeLimitMinutes: 10, maxConcurrentTickets: 1 },
  };
}

test('Needs review cannot release dependents; hold and paused admission remain visible after Done', () => {
  const snapshot = tasks();
  const second = () => taskList(snapshot)[1];
  expect(second()).toMatchObject({ group: 'Needs you', reason: 'Waiting for T001 to reach Done' });
  snapshot.tickets[0]!.status = 'done';
  snapshot.tickets[1]!.creationHold = true;
  expect(second()?.reason).toContain('Approve');
  snapshot.tickets[1]!.creationHold = false;
  snapshot.settings.paused = true;
  expect(second()?.reason).toContain('Global');
  snapshot.settings.paused = false;
  expect(second()?.group).toBe('Queued');
});

test('a run question takes precedence over progress and a settled failure keeps its diagnostic', () => {
  const snapshot = tasks();
  const ticket = snapshot.tickets[0]!;
  ticket.status = 'running'; ticket.runId = 'r';
  snapshot.runs.push({ id: 'r', repoId: 'p', ticketId: ticket.id, revision: 'a', status: 'running', started: 0, finished: null, pid: null, sessionId: null, sessionFile: null, snapshot: '', evidence: [], blocker: null, changedFiles: '', dialog: { id: 'question', method: 'input', title: 'Which rows?' }, error: null });
  expect(taskList(snapshot)[0]).toMatchObject({ group: 'Needs you', reason: 'Answer agent: Which rows?' });
  ticket.status = 'failed';
  Object.assign(snapshot.runs[0]!, { status: 'failed', dialog: null, error: 'Permission denied' });
  expect(taskList(snapshot)[0]).toMatchObject({ group: 'Needs you', reason: 'Permission denied' });
});
