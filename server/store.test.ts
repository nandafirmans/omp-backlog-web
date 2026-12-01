import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeStore, createStore, database, getBlob, putBlob, releaseBlobs, runSummaries } from './store';

test('run summaries drop only the output fields and leave the stored run intact', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omp-backlog-store-'));
  const store = createStore(root);
  try {
    const run = { id: 'run-1', repoId: 'repo', ticketId: 'T001', status: 'running', transcript: 'x'.repeat(1000), conversation: [{ id: 'a', kind: 'agent', text: 'hi' }] };
    database(store).query("INSERT INTO records(kind,id,value) VALUES('runs',?,?)").run(run.id, JSON.stringify(run));
    expect(runSummaries(store)).toEqual([{ id: 'run-1', repoId: 'repo', ticketId: 'T001', status: 'running' }] as unknown as ReturnType<typeof runSummaries>);
    expect(store.get('runs', 'run-1')).toMatchObject({ transcript: run.transcript, conversation: run.conversation });
  } finally {
    closeStore(store);
    await rm(root, { recursive: true, force: true });
  }
});

test('released blobs stay while another conversation or journal still names them', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omp-backlog-store-'));
  const store = createStore(root);
  try {
    const shared = putBlob(store, Buffer.from('shared'));
    const orphan = putBlob(store, Buffer.from('orphan'));
    expect(putBlob(store, Buffer.from('shared'))).toBe(shared);
    database(store).query("INSERT INTO records(kind,id,value) VALUES('agentWorkspaces','other',?)").run(JSON.stringify({ uploads: [{ name: 'a.txt', hash: shared }] }));
    releaseBlobs(store, [shared, orphan]);
    expect(Buffer.from(getBlob(store, shared)).toString()).toBe('shared');
    expect(() => getBlob(store, orphan)).toThrow('Retained attachment content is missing');
  } finally {
    closeStore(store);
    await rm(root, { recursive: true, force: true });
  }
});
