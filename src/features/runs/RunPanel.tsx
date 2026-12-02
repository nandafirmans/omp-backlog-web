import { useEffect, useRef, useState } from 'react';
import { Button, Tabs, Tag, Tooltip } from 'antd';
import { ChatCircleDotsIcon, FolderIcon, GaugeIcon, InfoIcon, ListChecksIcon, SealCheckIcon, ShieldCheckIcon, TerminalWindowIcon, TimerIcon, XIcon } from '@phosphor-icons/react';
import { Link } from 'react-router';
import type { Repo, Run, RunSummary, Ticket } from '../../../server/contracts';
import RunControls from './RunControls';
import DialogForm from './DialogForm';
import { isClaimed } from '../../../server/contracts';
import RunTranscript from './RunTranscript';
import RunUsage from './RunUsage';
import BudgetRetry, { budgetExhausted } from '../tickets/BudgetRetry';
import LifecycleProgress from './LifecycleProgress';
import { lifecycleLabels, lifecycleOwnsCompletion } from '../../lib/lifecyclePresentation';
import { errorMessage } from '../../../server/errors';
import { runsApi } from '../../lib/api';
import Status from '../../components/Status';
import type { Execute, RequestApi } from '../../lib/http';

const encode = encodeURIComponent;

export default function RunPanel({ run, ticket, repo, api, execute, busy, onClose }: { run: RunSummary; ticket?: Ticket; repo?: Repo; api: RequestApi; execute: Execute; busy: boolean; onClose: () => void }) {
  const section = useRef<HTMLElement>(null);
  useEffect(() => { section.current?.scrollIntoView({ block: 'start', behavior: 'instant' }); section.current?.focus({ preventScroll: true }); }, [run.id]);
  const old = !!ticket && run.revision !== ticket.revision;
  const [output, setOutput] = useState<Pick<Run, 'transcript' | 'conversation'>>();
  const [outputError, setOutputError] = useState('');
  // The snapshot omits run output. A live run streams output without changing its summary, so reload it on every snapshot refresh; a settled run only when its summary changes.
  const outputKey = isClaimed(run.status) ? run : JSON.stringify(run);
  useEffect(() => {
    let active = true;
    runsApi.get(api, run.id).then(
      value => { if (active) { setOutput({ transcript: value.transcript, conversation: value.conversation }); setOutputError(''); } },
      cause => { if (active) setOutputError(`Could not load run output: ${errorMessage(cause)}`); },
    );
    return () => { active = false; };
  }, [api, run.id, outputKey]);
  const [view, setView] = useState('transcript');
  const unresolvedSummary = useRef<HTMLElement>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const firstUnresolved = run.verification?.find(receipt => receipt.outcome !== 'passed');
  useEffect(() => {
    if (view !== 'evidence' || !focusRequest || !unresolvedSummary.current) return;
    const frame = requestAnimationFrame(() => {
      const summary = unresolvedSummary.current;
      if (!summary) return;
      if (summary.parentElement instanceof HTMLDetailsElement) summary.parentElement.open = true;
      summary.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [view, focusRequest]);
  return <section ref={section} className="panel run-panel" tabIndex={-1} aria-labelledby="run-heading">
    <div className="section-heading run-heading">
      <div>
        <h1 id="run-heading">Run details</h1>
        {ticket ? <Link className="run-ticket-link" to={`/projects/${encode(run.repoId)}/tickets/${encode(run.ticketId)}`}>{ticket.id} · {ticket.title}</Link> : <p className="run-reference">{repo?.name ?? run.repoId} / {run.ticketId}</p>}
      </div>
      <div className="toolbar">
        <Status value={run.status} />
        <RunControls run={run} api={api} execute={execute} busy={busy} />
        <Button icon={<XIcon size={16} aria-hidden="true" />} onClick={onClose}>Close run</Button>
      </div>
    </div>
    {run.status === 'stopping' && <p className="notice" role="status">Stopping... Waiting for the agent and its child work to actually stop. Completed actions are not rolled back.</p>}
    {old && <p className="warning-text">Requirements changed during or after this run. This evidence belongs to an older revision and cannot complete the current ticket.</p>}
    {run.error && <p role="alert" className="error-banner">{run.error}</p>}
    {ticket && budgetExhausted(run) && <div className="toolbar"><BudgetRetry run={run} ticket={ticket} api={api} execute={execute} busy={busy} /></div>}
    {run.blocker && <details className="blocker-box run-blocker">
      <summary>Blocker and recovery instructions</summary>
      <p>{run.blocker}</p>
      <Link to={`/projects/${encode(run.repoId)}/tickets/${encode(run.ticketId)}?tab=recovery`}>Open ticket recovery</Link>
    </details>}
    {run.dialog && <DialogForm key={run.dialog.id} dialog={run.dialog} runId={run.id} repoId={run.repoId} api={api} execute={execute} busy={busy} />}
    {run.reviewFeedback && <section className="detail-section"><h3><ChatCircleDotsIcon size={16} aria-hidden="true" />Human change request<Tooltip title="Linked to this run and revision; supplied to the next authorized attempt."><Button type="text" size="small" aria-label="About change requests" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip></h3><pre tabIndex={0}>{run.reviewFeedback.message}</pre></section>}
    {(run.recoveryNote || run.recoveryContext) && <details className="run-context">
      <summary>{run.recoveryContext ? 'Reviewed recovery handoff' : 'Recovery note'}</summary>
      {run.recoveryContext && <>
        <p>From the <Link to={`/runs/${encode(run.recoveryContext.sourceRunId)}`}>blocked source run</Link>. Previous evidence is context, not fresh verification.</p>
        <p className="evidence-prose">{run.recoveryContext.note.instructions}</p>
      </>}
      {run.recoveryNote && <>
        <p>{run.recoveryNote.reviewed ? 'Operator reviewed for retry' : 'Saved only · not approved for execution'} · revision {run.recoveryNote.revision.slice(0, 10)}</p>
        <p className="evidence-prose">{run.recoveryNote.instructions}</p>
      </>}
    </details>}
    <div className="run-summary-line">
      <span>{run.verification?.length ?? 0} checks · {run.evidence.length} evidence notes</span>
      {run.lifecycle && <><Tag className={run.lifecycle.phase === 'assistance' ? 'attention' : ''}>{lifecycleLabels[run.lifecycle.phase]}</Tag><Button type="link" onClick={() => setView('evidence')}>{run.lifecycle.phase === 'assistance' ? 'Recovery evidence' : `${run.lifecycle.verification.length} host checks · ${run.lifecycle.reviews.length} independent reviews`}</Button></>}
      {firstUnresolved && <Button type="link" onClick={() => { setView('evidence'); setFocusRequest(value => value + 1); }}>Unresolved checks</Button>}
      {run.status === 'needs_review' && !lifecycleOwnsCompletion(run) && <span className="warning-text">Awaiting human review · not accepted</span>}
    </div>
    <Tabs className="run-views" activeKey={view} onChange={setView} tabBarGutter={12} aria-label="Run sections" items={[
      { key: 'transcript', label: <span className="icon-heading"><TerminalWindowIcon size={16} aria-hidden="true" />Transcript</span>, forceRender: true, children: <>{outputError && <p className="error-banner" role="alert">{outputError}</p>}{output ? <RunTranscript key={run.id} run={{ ...run, ...output }} /> : !outputError && <p className="run-transcript-empty" role="status">Loading run output…</p>}</> },
      { key: 'evidence', label: <span className="icon-heading"><ListChecksIcon size={16} aria-hidden="true" />Evidence ({run.evidence.length + (run.verification?.length ?? 0) + (run.lifecycle?.verification.length ?? 0) + (run.lifecycle?.reviews.length ?? 0)})</span>, forceRender: true, children: <div className="run-evidence">
        <LifecycleProgress run={run} />
        <section className="detail-section"><h3><SealCheckIcon size={16} aria-hidden="true" />Acceptance evidence<Tooltip title="Agent claims, not independent verification. Review every criterion before accepting this revision."><Button type="text" size="small" aria-label="About acceptance evidence" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip></h3>
          {ticket && !old && ticket.criteria.length > 0 && <details className="run-record"><summary>Requirements · {ticket.criteria.length} criteria</summary><ol className="criteria-list">{ticket.criteria.map((criterion, i) => <li key={`${i}-${criterion}`}>{criterion}</li>)}</ol></details>}
          {run.evidence.length ? <div className="run-records">{run.evidence.map((item, i) => <details className="run-record" key={i}><summary><span className="run-record-index">{i + 1}.</span> {item.split('\n').find(line => line.trim()) || 'Recorded evidence'}</summary><p className="run-record-body evidence-prose">{item}</p></details>)}</div> : <p className="muted">No agent evidence recorded.</p>}
        </section>
        <section className="detail-section"><h3><ShieldCheckIcon size={16} aria-hidden="true" />Verification receipts<Tooltip title="Outcomes, commands and recipes are agent-reported. The host records receipt time and artifact hash, not whether a check ran or is correct."><Button type="text" size="small" aria-label="About verification receipts" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip></h3>
          {run.verification?.length ? <div className="run-records">{run.verification.map(receipt => <details className="run-record" key={receipt.id}><summary ref={receipt.id === firstUnresolved?.id ? unresolvedSummary : undefined}><Tag className={`run-outcome run-outcome-${receipt.outcome}`}>{receipt.outcome.replaceAll('_', ' ')}</Tag> {receipt.criterion}</summary><div className="run-record-body"><p>{receipt.feature} → {receipt.entryPoint}</p><pre tabIndex={0}>{receipt.method}{'\n'}{receipt.details}</pre><p>Recipe (reported): {receipt.recipe}</p><small>Run {receipt.runId} · revision {receipt.revision} · recorded {new Date(receipt.recorded).toLocaleString()}</small>{receipt.artifact && <p><a href={`/api/runs/${encode(run.id)}/proof/${encode(receipt.artifact.id)}`} download>{receipt.artifact.name}</a> · {receipt.artifact.size} bytes · SHA-256 <code>{receipt.artifact.sha256}</code></p>}</div></details>)}</div> : <p className="muted">No structured receipts. Legacy text evidence is unverified.</p>}
        </section>
      </div> },
      { key: 'files', label: <span className="icon-heading"><FolderIcon size={16} aria-hidden="true" />Files</span>, children: <section className="detail-section"><h3><FolderIcon size={16} aria-hidden="true" />Changed files<Tooltip title="Recorded workspace changes, not an acceptance decision."><Button type="text" size="small" aria-label="About changed files" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip></h3><pre className="transcript" tabIndex={0}>{run.changedFiles || (repo?.git ? 'No changed-file summary recorded.' : 'Git change tracking unavailable for this workspace.')}</pre></section> },
      { key: 'runtime', label: <span className="icon-heading"><GaugeIcon size={16} aria-hidden="true" />Usage</span>, children: <>
        <RunUsage run={run} />
        <details className="run-technical-details"><summary>Run identifiers &amp; timing</summary><dl className="run-metadata">
          <div><dt>Run</dt><dd>{run.id}</dd></div>
          <div><dt>Revision</dt><dd>{run.revision}</dd></div>
          <div><dt>Mode</dt><dd>{run.configuration?.engineeringMode === 'standard' ? 'Standard OMP' : 'OMP + pstack'}{!run.configuration?.engineeringMode && ' · legacy'}</dd></div>
          <div><dt>OMP session</dt><dd>{run.sessionId || 'Not recorded yet'}</dd></div>
          <div><dt>Started</dt><dd>{new Date(run.started).toLocaleString()}</dd></div>
          <div><dt>Finished</dt><dd>{run.finished ? new Date(run.finished).toLocaleString() : 'Not settled'}</dd></div>
        </dl></details>
        {run.progress && <section className="detail-section" aria-label="Observed progress"><h3><TimerIcon size={16} aria-hidden="true" />Observed progress<Tooltip title="Activity and token figures are not completion or proof of correctness. Criterion outcomes remain agent-reported."><Button type="text" size="small" aria-label="About observed progress" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip></h3><div className="ticket-facts"><p><span>Phase</span>{run.progress.phase}</p><p><span>Latest action</span>{run.progress.latestAction}</p><p><span>Time limit</span>{new Date(run.progress.deadline).toLocaleString()}</p></div></section>}
      </> },
    ]} />
  </section>;
}
