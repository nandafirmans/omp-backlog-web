import { useEffect, useState } from 'react';
import { Button, Input, Modal } from 'antd';
import { ArrowClockwiseIcon, PaperPlaneTiltIcon } from '@phosphor-icons/react';
import { Link, useBlocker, useNavigate } from 'react-router';
import type { Repo } from '../../../shared/contracts';
import type { TaskRequest } from '../../../shared/task-request';
import { jsonRequest, type Execute, type RequestApi } from '../../lib/http';
import { modes } from '../workspace/Workspace';
import { agentPath } from './ViewSwitch';

interface Props { repo: Repo; requests: TaskRequest[]; request?: TaskRequest; api: RequestApi; execute: Execute; busy: boolean }
type Submission = Pick<TaskRequest, 'prompt' | 'key' | 'intent'>;

export default function TaskComposer({ repo, requests, request, api, execute, busy }: Props) {
  const navigate = useNavigate();
  const storage = `omp-task:${repo.id}`;
  const [pending, setPending] = useState<Submission | null>(() => request ? null : JSON.parse(sessionStorage.getItem(storage) ?? 'null'));
  const [text, setText] = useState(pending?.prompt ?? '');
  const accepted = pending && requests.find(item => item.repoId === repo.id && item.key === pending.key);
  const dirty = !!text && !pending && (!request || request.state === 'clarification');
  const blocker = useBlocker(dirty && !busy);
  const intent = pending?.intent ?? (repo.mode === 'automatic' ? 'delegate' : 'prepare');
  const held = request ? request.intent !== 'delegate' || request.mode !== 'automatic' || request.modeVersion !== (repo.modeVersion ?? 0) : intent === 'prepare';
  const base = `/api/repos/${encodeURIComponent(repo.id)}/task-requests`;
  const discuss = <Link to={`/projects/${encodeURIComponent(repo.id)}/tickets/new/agent`}>Discuss in Classic</Link>;

  useEffect(() => {
    if (!accepted) return;
    sessionStorage.removeItem(storage);
    void navigate(`${agentPath(repo.id)}?request=${accepted.id}`, { replace: true });
  }, [accepted, storage, navigate, repo.id]);
  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = true; }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function submit() {
    if (busy || !text.trim()) return;
    if (request) {
      void execute('Answer submitted.', async () => { await api(`${base}/${request.id}/answer`, jsonRequest('POST', { attempt: request.attempt, answer: text })); });
      return;
    }
    const data: Submission = pending ?? { key: crypto.randomUUID(), prompt: text, intent };
    sessionStorage.setItem(storage, JSON.stringify(data));
    setPending(data);
    void execute('Request received.', async () => {
      try { await api(base, jsonRequest('POST', data)); }
      catch (error) {
        if (error instanceof Error && 'status' in error && error.status === 400) { sessionStorage.removeItem(storage); setPending(null); }
        throw error;
      }
    });
  }

  return <section className="panel task-composer" aria-labelledby="compose-title">
    <Modal title="Leave unsent text?" open={blocker.state === 'blocked'} okText="Discard text" cancelText="Keep editing" onOk={() => blocker.proceed?.()} onCancel={() => blocker.reset?.()}>This text hasn’t been sent. Leaving will discard it.</Modal>
    <h2 id="compose-title">{!request ? 'New task' : request.state === 'clarification' ? 'Answer the agent' : request.state === 'failed' ? 'Request failed' : request.state === 'published' ? 'Tickets created' : request.state === 'publishing' ? 'Saving tickets…' : 'Preparing task…'}</h2>
    <p className="task-context">{repo.name} · {modes[repo.mode]} · {repo.completion?.mode === 'autonomous' ? 'Autonomous completion' : 'Human review'}</p>
    {request && <><p className="task-prompt">{request.prompt}</p>{request.replies.map((reply, index) => <details key={index}><summary>Reply {index + 1}</summary><p>{reply.questions.join(' ')}</p><p>{reply.answer}</p></details>)}
      {request.tokens !== undefined && <p className="muted">Preparation: {request.tokens.toLocaleString()} tokens</p>}
      {request.state === 'published' && request.tickets.map(id => <Link key={id} to={agentPath(repo.id, id)}>Open {id}</Link>)}
      {request.state === 'failed' && <><p className="error-banner" role="alert">{request.error}</p><div className="toolbar">{!request.needsDiscussion && <Button disabled={busy} icon={<ArrowClockwiseIcon size={16} aria-hidden="true" />} onClick={() => void execute('Retry requested.', async () => { await api(`${base}/${request.id}/retry`, jsonRequest('POST', { attempt: request.attempt })); })}>{request.publicationId ? 'Retry publication' : 'Retry preparation'}</Button>}{discuss}</div></>}
    </>}
    {(!request || request.state === 'clarification') && <form onSubmit={event => { event.preventDefault(); submit(); }}>
      <label htmlFor="task-description">{request ? request.questions.join('\n') : 'What should change?'}</label>
      <Input.TextArea id="task-description" autoSize={{ minRows: 5, maxRows: 16 }} value={text} readOnly={!!pending || busy} onChange={event => setText(event.target.value)} placeholder={request ? 'Give the missing details' : 'Describe the outcome and how to check it. Use @path to include a project file.'} />
      <p className="muted">{held ? 'Saves drafts. Each revision needs approval, even if execution later becomes Automatic.' : 'Eligible tickets can start without approval. Commands run with your permissions, outside a sandbox.'}</p>
      {pending && !busy && !accepted && <p className="warning-text" role="alert">No receipt yet. Resubmit the same request to check or complete delivery.</p>}
      <div className="toolbar"><Button type="primary" htmlType="submit" disabled={!text.trim() || busy || !!accepted} icon={<PaperPlaneTiltIcon size={16} aria-hidden="true" />}>{request ? 'Send answer' : intent === 'delegate' ? 'Delegate task' : 'Prepare task'}</Button>{!request && discuss}</div>
    </form>}
  </section>;
}
