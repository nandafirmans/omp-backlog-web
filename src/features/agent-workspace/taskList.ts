import { isClaimed, type Snapshot, type Ticket, type RunSummary, type Repo } from '../../../shared/contracts';
import { lifecycleLabels, terminalHostFailure } from '../../lib/lifecyclePresentation';

function nextAction(ticket: Ticket, repo: Repo, run: RunSummary | undefined, snapshot: Snapshot, tickets: Map<string, Ticket>, hasHistory: boolean, active: RunSummary[]) {
  const needs = (reason: string) => ({ group: 'Needs you', reason });
  const working = (reason: string) => ({ group: 'In progress', reason });
  if (run?.dialog) return needs(`Answer agent: ${run.dialog.title || run.dialog.message || 'Response required'}`);
  if (ticket.status === 'needs_review') return needs('Review evidence and accept or request changes');
  if (ticket.status === 'blocked' || ticket.status === 'failed' || ticket.status === 'interrupted') {
    const failure = run && terminalHostFailure(run);
    const check = run?.verification?.find(item => item.outcome !== 'passed');
    if (failure) return needs(`Host check failed: ${failure.diagnostic || failure.receipt.argv.join(' ')}`);
    if (check) return needs(`Agent check ${check.outcome.replaceAll('_', ' ')}: ${check.details || check.criterion}`);
    return needs(run?.blocker || run?.error || run?.lifecycle?.exception || 'Inspect partial work before retrying');
  }
  if (ticket.status === 'paused') return needs('Resume or cancel the paused run');
  if (ticket.status === 'stopping') return working('Waiting for owned work to stop');
  if (ticket.status === 'running') return working(run?.lifecycle ? lifecycleLabels[run.lifecycle.phase] : run?.progress?.latestAction || 'Agent working');
  if (ticket.error) return needs(ticket.error);
  if (ticket.status === 'done') return { group: 'Done', reason: run?.lifecycle?.publication?.commit ? `Published ${run.lifecycle.publication.commit.slice(0, 10)}` : 'View result and evidence' };
  if (!ticket.criteria.length) return needs('Add acceptance criteria');
  if (ticket.creationHold || (ticket.approvedRevision !== ticket.revision && (repo.mode === 'approved' || (ticket.status === 'draft' && hasHistory)))) return needs('Approve this revision');
  const waiting = ticket.dependencies.filter(id => {
    const prerequisite = tickets.get(`${repo.id}/${id}`);
    return !prerequisite || prerequisite.error || prerequisite.status !== 'done';
  });
  if (waiting.length) return needs(`Waiting for ${waiting.join(', ')} to reach Done`);
  if (repo.handoff && repo.handoff.continueTicketId !== ticket.id) return needs('Reconcile workspace before new starts');
  if (snapshot.settings.paused) return needs('Global starts paused');
  if (repo.mode === 'paused') return needs('Project starts paused');
  const owner = active.find(item => item.repoId === repo.id);
  return { group: 'Queued', reason: owner ? `Waiting for ${owner.ticketId} to release the workspace` : active.length >= snapshot.settings.maxConcurrentTickets ? 'Waiting for a scheduler slot' : 'Waiting for scheduler admission' };
}

export function taskList(snapshot: Snapshot) {
  const active = snapshot.runs.filter(item => isClaimed(item.status));
  const projects = new Map(snapshot.repos.map(repo => [repo.id, repo]));
  const runs = new Map(snapshot.runs.map(run => [run.id, run]));
  const history = new Set(snapshot.runs.map(run => `${run.repoId}/${run.ticketId}`));
  const tickets = new Map(snapshot.tickets.filter(ticket => !ticket.removed).map(ticket => [`${ticket.repoId}/${ticket.id}`, ticket]));
  return Array.from(tickets, ([key, ticket]) => {
    const repo = projects.get(ticket.repoId)!;
    const run = ticket.runId ? runs.get(ticket.runId) : undefined;
    return { key, ticket, repo, run, ...nextAction(ticket, repo, run, snapshot, tickets, history.has(key), active) };
  }).sort((a, b) => a.ticket.order - b.ticket.order || a.key.localeCompare(b.key));
}
