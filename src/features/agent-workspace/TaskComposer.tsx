import { useEffect, useState } from 'react';
import { Button } from 'antd';
import { ArrowClockwiseIcon, PaperPlaneTiltIcon } from '@phosphor-icons/react';
import { Link, useNavigate } from 'react-router';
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
  const [pending] = useState<Submission | null>(() => request ? null : JSON.parse(sessionStorage.getItem(storage) ?? 'null'));
  const accepted = pending && requests.find(item => item.repoId === repo.id && item.key === pending.key);
  const held = pending?.intent !== 'delegate';
  const base = `/api/repos/${encodeURIComponent(repo.id)}/task-requests`;
  const chatPath = `${agentPath(repo.id)}/chat`;
  const discuss = <Link to={chatPath}>Open chat</Link>;

  useEffect(() => {
    if (!accepted) return;
    sessionStorage.removeItem(storage);
    void navigate(`${agentPath(repo.id)}?request=${accepted.id}`, { replace: true });
  }, [accepted, storage, navigate, repo.id]);

  function submit() {
    if (busy || !pending) return;
    void execute('Request received.', async () => {
      try { await api(base, jsonRequest('POST', pending)); }
      catch (error) {
        if (error instanceof Error && 'status' in error && error.status === 400) {
          sessionStorage.removeItem(storage);
          void navigate(chatPath, { replace: true });
        }
        throw error;
      }
    });
  }

  return <section className="panel task-composer" aria-labelledby="compose-title">
    <h2 id="compose-title">{!request ? 'Recover pending request' : request.state === 'failed' ? 'Request failed' : request.state === 'published' ? 'Tickets created' : request.state === 'publishing' ? 'Saving tickets…' : 'Preparing task…'}</h2>
    <p className="task-context">{repo.name} · {modes[repo.mode]} · {repo.completion?.mode === 'autonomous' ? 'Autonomous completion' : 'Human review'}</p>
    {request && <><p className="task-prompt">{request.prompt}</p>{request.replies.map((reply, index) => <details key={index}><summary>Reply {index + 1}</summary><p>{reply.questions.join(' ')}</p><p>{reply.answer}</p></details>)}
      {request.tokens !== undefined && <p className="muted">Preparation: {request.tokens.toLocaleString()} tokens</p>}
      {request.state === 'published' && request.tickets.map(id => <Link key={id} to={agentPath(repo.id, id)}>Open {id}</Link>)}
      {request.state === 'failed' && <><p className="error-banner" role="alert">{request.error}</p><div className="toolbar">{!request.needsDiscussion && <Button disabled={busy} icon={<ArrowClockwiseIcon size={16} aria-hidden="true" />} onClick={() => void execute('Retry requested.', async () => { await api(`${base}/${request.id}/retry`, jsonRequest('POST', { attempt: request.attempt })); })}>{request.publicationId ? 'Retry publication' : 'Retry preparation'}</Button>}{discuss}</div></>}
    </>}
    {pending && <>
      <p className="task-prompt">{pending.prompt}</p>
      <p className="muted">{held ? 'Saves drafts. Each revision needs approval, even if execution later becomes Automatic.' : 'Eligible tickets can start without approval. Commands run with your permissions, outside a sandbox.'}</p>
      {!busy && !accepted && <p className="warning-text" role="alert">No receipt yet. Retry the same saved request to check or complete delivery.</p>}
      <div className="toolbar"><Button type="primary" disabled={busy || !!accepted} icon={<PaperPlaneTiltIcon size={16} aria-hidden="true" />} onClick={submit}>Retry saved request</Button>{discuss}</div>
    </>}
  </section>;
}
