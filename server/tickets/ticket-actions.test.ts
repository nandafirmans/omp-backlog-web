import { afterAll, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Repo, Run, Status, Ticket } from '../../shared/contracts';
import { closeStore, createStore } from '../store';
import { applyTicketAction } from './ticket-actions';

const root = await mkdtemp(join(tmpdir(), 'omp-backlog-actions-'));
const store = createStore(root);
afterAll(async () => { closeStore(store); await rm(root, { recursive: true, force: true }); });

const handoff = { id: 'gate', runId: 'run-1', detected: 1, files: ['src/a.ts'], reason: 'Dirty workspace' };
const baseRepo: Repo = { id: 'repo', name: 'Fixture', path: root, git: true, mode: 'approved', lastStarted: 0 };
const baseTicket: Ticket = { id: 'T001', repoId: 'repo', title: 'Fixture', markdown: '', revision: 'rev-1', approvedRevision: null, status: 'draft', dependencies: [], criteria: ['Works'], attachments: [], error: null, order: 1, removed: false, runId: 'run-1', executionVersion: 'exec-1' };
const baseRun: Run = { id: 'run-1', repoId: 'repo', ticketId: 'T001', revision: 'rev-1', status: 'failed', started: 1, finished: 2, pid: null, sessionId: null, sessionFile: null, snapshot: '', transcript: '', evidence: ['Report'], blocker: null, changedFiles: '', dialog: null, error: null };

interface Case {
  name: string;
  ticket?: Partial<Ticket>;
  run?: Partial<Run>;
  repo?: Partial<Repo>;
  input: Record<string, unknown>;
  error?: [number, string];
  expectTicket?: Partial<Ticket>;
  expectRun?: Partial<Run>;
  expectContinue?: string;
}

const current = { executionVersion: 'exec-1' };
const cases: Case[] = [
  { name: 'approve queues a draft and lifts its creation hold', ticket: { creationHold: true }, input: { action: 'approve', ...current }, expectTicket: { status: 'ready', approvedRevision: 'rev-1', creationHold: undefined } },
  { name: 'approve refuses stale execution settings', input: { action: 'approve', executionVersion: 'old' }, error: [409, 'execution settings changed'] },
  { name: 'approve refuses an invalid ticket', ticket: { error: 'Missing criteria' }, input: { action: 'approve', ...current }, error: [400, 'Missing criteria'] },
  { name: 'approve refuses a running ticket', ticket: { status: 'running' }, input: { action: 'approve', ...current }, error: [409, 'appropriate review'] },
  { name: 'approve refuses a draft whose run is blocked', run: { status: 'blocked' }, input: { action: 'approve', ...current }, error: [409, 'recovery instructions'] },
  { name: 'retry requeues a failed ticket and lets it continue its own gate', ticket: { status: 'failed' }, repo: { handoff }, input: { action: 'retry', ...current }, expectTicket: { status: 'ready', approvedRevision: 'rev-1' }, expectContinue: 'T001' },
  { name: 'retry refuses a blocked ticket', ticket: { status: 'blocked' }, input: { action: 'retry', ...current }, error: [409, 'recovery instructions'] },
  { name: 'retry refuses a done ticket', ticket: { status: 'done' }, input: { action: 'retry', ...current }, error: [409, 'cannot be retried'] },
  { name: 'unapprove returns Ready to a held Draft and releases the gate', ticket: { status: 'ready', approvedRevision: 'rev-1' }, repo: { handoff: { ...handoff, continueTicketId: 'T001' } }, input: { action: 'unapprove' }, expectTicket: { status: 'draft', approvedRevision: null, creationHold: true }, expectContinue: undefined },
  { name: 'unapprove refuses a draft', input: { action: 'unapprove' }, error: [409, 'Only Ready'] },
  { name: 'done accepts reviewed evidence on ticket and run', ticket: { status: 'needs_review' }, run: { status: 'needs_review' }, input: { action: 'done' }, expectTicket: { status: 'done' }, expectRun: { status: 'done' } },
  { name: 'done refuses a run without evidence', ticket: { status: 'needs_review' }, run: { status: 'needs_review', evidence: [] }, input: { action: 'done' }, error: [409, 'acceptance evidence'] },
  { name: 'done refuses evidence for another revision', ticket: { status: 'needs_review' }, run: { status: 'needs_review', revision: 'rev-0' }, input: { action: 'done' }, error: [409, 'this revision'] },
  { name: 'done refuses while the autonomous lifecycle owns the candidate', ticket: { status: 'needs_review' }, run: { status: 'needs_review', lifecycle: { phase: 'reviewing' } as Run['lifecycle'] }, input: { action: 'done' }, error: [409, 'Autonomous lifecycle'] },
  { name: 'changes records feedback, requeues, and continues the gate', ticket: { status: 'needs_review' }, run: { status: 'needs_review' }, repo: { handoff }, input: { action: 'changes', feedback: ' Fix the empty state ', ...current }, expectTicket: { status: 'ready', approvedRevision: 'rev-1' }, expectRun: { reviewFeedback: { message: 'Fix the empty state', recorded: expect.any(Number) as unknown as number } }, expectContinue: 'T001' },
  { name: 'changes requires feedback', ticket: { status: 'needs_review' }, run: { status: 'needs_review' }, input: { action: 'changes', feedback: '  ', ...current }, error: [400, 'Describe the required changes'] },
  { name: 'reorder sets the order', input: { action: 'reorder', order: 7 }, expectTicket: { order: 7, status: 'draft' } },
  { name: 'reorder requires a finite order', input: { action: 'reorder', order: Number.NaN }, error: [400, 'Invalid order'] },
  { name: 'unknown actions are refused', input: { action: 'ship' }, error: [400, 'Unknown ticket action'] },
];

const state = () => JSON.stringify([store.list('repos'), store.list('tickets'), store.list('runs')]);

for (const c of cases) test(c.name, () => {
  store.save('repos', { ...baseRepo, ...c.repo });
  store.save('runs', { ...baseRun, ...c.run });
  const ticket = { ...baseTicket, ...c.ticket };
  store.save('tickets', ticket);
  const input = { revision: ticket.revision, ...c.input };
  if (c.error) {
    const before = state();
    let caught: unknown;
    try { applyTicketAction(store, structuredClone(ticket), input); } catch (cause) { caught = cause; }
    expect(caught).toMatchObject({ status: c.error[0], message: expect.stringContaining(c.error[1]) });
    expect(state()).toBe(before);
    return;
  }
  const result = applyTicketAction(store, structuredClone(ticket), input);
  const stored = store.get('tickets', 'repo/T001');
  expect(stored).toEqual(result);
  if (c.expectTicket) for (const [key, value] of Object.entries(c.expectTicket)) expect(stored?.[key as keyof Ticket]).toEqual(value);
  if (c.expectRun) expect(store.get('runs', 'run-1')).toMatchObject(c.expectRun);
  if ('expectContinue' in c) expect(store.get('repos', 'repo')?.handoff?.continueTicketId).toBe(c.expectContinue);
});

test('a write that fails partway rolls back the earlier writes', () => {
  store.save('repos', { ...baseRepo, handoff });
  store.save('runs', { ...baseRun, status: 'needs_review' });
  const ticket = { ...baseTicket, status: 'needs_review' as Status };
  store.save('tickets', ticket);
  const before = state();
  const save = store.save;
  // Fail the final run save, after the repository handoff was already written.
  store.save = ((kind, value) => { if (kind === 'runs') throw new Error('disk full'); save(kind, value); }) as typeof store.save;
  try {
    expect(() => applyTicketAction(store, structuredClone(ticket), { revision: 'rev-1', action: 'changes', feedback: 'Fix it', ...current })).toThrow('disk full');
  } finally { store.save = save; }
  expect(state()).toBe(before);
});
