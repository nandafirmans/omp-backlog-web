import { Button } from 'antd';
import type { AgentWorkspaceSnapshot, ResponseOperation } from '../../../shared/agent-workspace-contracts';
import type { PublicationInspection } from './TicketCreationModal';

interface Props {
  batchOperations: NonNullable<AgentWorkspaceSnapshot['batchOperations']>;
  responseOperations: ResponseOperation[];
  inspections: Record<string, PublicationInspection>;
  disabled: boolean;
  onInspect: (publicationId: string) => void;
  onResume: (publicationId: string) => void;
}

/** Saved publications stuck mid-way that no chat response owns; those are recovered from the response instead. */
export default function InterruptedPublications({ batchOperations, responseOperations, inspections, disabled, onInspect, onResume }: Props) {
  const interrupted = batchOperations.filter(item => ['publishing', 'blocked'].includes(item.state) && !responseOperations.some(result => result.publicationId === item.publicationId));
  if (!interrupted.length) return null;
  return <details className="agent-safety-help"><summary>Interrupted saved publications</summary>
    <p>Only previously accepted publications can resume. New tickets use the response action.</p>
    {interrupted.map(item => {
      const inspection = inspections[item.publicationId];
      return <section key={item.publicationId}><p>{item.tickets.map(ticket => ticket.id).join(', ')} · {item.state}{item.error ? ` · ${item.error}` : ''}</p>
        <Button disabled={disabled} onClick={() => onInspect(item.publicationId)}>Inspect recovery</Button>
        {inspection && <><p>{inspection.reasons.join(' ') || (inspection.safeToResume ? 'Safe to resume the saved publication.' : 'Manual reconciliation required.')}</p>{inspection.safeToResume && <Button disabled={disabled} onClick={() => onResume(item.publicationId)}>Resume same publication</Button>}</>}
      </section>;
    })}
  </details>;
}
