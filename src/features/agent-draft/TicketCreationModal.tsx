import type { ReactNode } from 'react';
import { Button, Modal, Spin } from 'antd';
import { Link } from 'react-router';
import type { ResponseGenerationModels, ResponseOperation } from '../../../shared/agent-workspace-contracts';
import ModelPicker from '../../components/ModelPicker';
import MessageMarkdown from './MessageMarkdown';

export interface PublicationInspection { confirmation: string; state: string; safeToResume: boolean; reasons: string[] }

interface Props {
  open: boolean;
  onClose: () => void;
  ticketListPath: string;
  taskAction: string;
  /** Assistant response the tickets are generated from. */
  source: string;
  result?: ResponseOperation;
  inspection?: PublicationInspection;
  operation: string;
  error: string;
  busy: boolean;
  disabled: boolean;
  unavailable: boolean;
  /** Reply composer shown when generation asks for clarification. */
  composer: ReactNode;
  pendingSend: boolean;
  generationModels?: ResponseGenerationModels;
  generationModel: string;
  generationThinking: string;
  onThinkingChange: (thinking: string) => void;
  onDiscoverModels: (model?: string) => void;
  onRetry: (selection?: ResponseOperation['generation']) => void;
  onCheck: () => void;
  onInspect: (publicationId: string) => void;
  onResume: (publicationId: string) => void;
}

/** Status and recovery for ticket generation from one response; closing never cancels generation. */
export default function TicketCreationModal({ open, onClose, ticketListPath, taskAction, source, result, inspection, operation, error, busy, disabled, unavailable, composer, pendingSend,
  generationModels, generationModel, generationThinking, onThinkingChange, onDiscoverModels, onRetry, onCheck, onInspect, onResume }: Props) {
  return <Modal className="agent-generation-modal" title="Ticket creation" destroyOnHidden open={open} onCancel={onClose} footer={<Button onClick={onClose}>Back to chat</Button>} width={1040} style={{ top: 24 }} styles={{ body: { maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto' } }}>
    <div className="agent-generation">
    <p className="muted">From this assistant response. Closing this window does not cancel generation.</p>
    <details className="agent-generation-source"><summary>Source response</summary><div className="agent-message-content"><MessageMarkdown text={source} /></div></details>
    <div role="status" aria-live="polite" className="agent-generation-status">
      {(!result && !!operation || result?.state === 'generating' || result?.state === 'publishing') && <Spin size="small" />}
      <strong>{!result ? operation ? 'Starting ticket generation…' : 'Ticket status not confirmed' : result.state === 'generating' ? 'Generating tickets…' : result.state === 'publishing' ? 'Saving tickets…' : result.state === 'complete' ? 'Tickets saved' : result.state === 'clarification' ? 'Your input is needed' : result.state === 'blocked' ? 'Saving is blocked' : 'Generation interrupted'}</strong>
    </div>
    {result?.generation && <p className="muted">Generation model: {result.generation.model.provider}/{result.generation.model.id} · {result.generation.thinking}</p>}
    {(error || result?.error) && <div className="error-banner" role="alert">{result?.error && <p>{result.error}</p>}{error && error !== result?.error && <p>{error}</p>}<p>Your conversation and unsent message are preserved. Nothing is retried automatically.</p></div>}
    {!result && !operation && <Button disabled={disabled} onClick={onCheck}>Check ticket creation</Button>}
  {result && <>
    {result.questions?.map((question, i) => <p key={i}>{question}</p>)}
    {result.state !== 'complete' && <Button disabled={disabled || !!operation} onClick={onCheck}>Check ticket creation</Button>}
    {result.state === 'clarification' && <><p className="muted">Reply continues chat without creating tickets. Choose {taskAction} on the new completed response.</p>{composer}{pendingSend && <div className="notice"><p>A saved Send needs reconciliation before another reply.</p><Button onClick={onClose}>Review pending Send in chat</Button></div>}</>}
    {result.state === 'interrupted' && !result.publicationId && !result.tickets.length && <>
      <details className="agent-generation-options" onToggle={event => { if (event.currentTarget.open && !generationModels && !busy) onDiscoverModels(); }}>
        <summary>Change generation model</summary>
        <p className="muted">Only ticket generation changes. The saved response, retained context and chat model stay unchanged. Retrying makes a new model request.</p>
        {generationModels?.saved.model && <p className="muted">Previous selection: {generationModels.saved.model.provider}/{generationModels.saved.model.id} · {generationModels.saved.thinking}</p>}
        {generationModels?.requiresImages && <p>The saved context includes images. Choose an image-capable model.</p>}
        {operation === 'Loading generation models…' && <p role="status">Loading available models and supported thinking levels…</p>}
        {generationModels && <ModelPicker modelLabel="Generation model" modelAriaLabel="Generation model" thinkingAriaLabel="Generation thinking level"
          model={generationModel || undefined} thinking={generationThinking || undefined} disabled={unavailable}
          modelPlaceholder="Choose an available model" thinkingPlaceholder="Choose thinking"
          modelOptions={generationModels.models.map(model => ({ value: `${model.provider}/${model.id}`, label: `${model.name} · ${model.provider}${model.images ? ' · images' : ''}`, disabled: generationModels.requiresImages && !model.images }))}
          thinkingOptions={generationModels.thinkingLevels.map(level => ({ value: level, label: level }))}
          thinkingDisabled={generationModels.model !== generationModel || !generationModels.thinkingLevels.length}
          onModelChange={model => onDiscoverModels(model)} onThinkingChange={onThinkingChange} />}
        {generationModels && !generationModels.models.length && <p>No models are available. Check the chat engine and its sign-in on the computer running this app, then reload models.</p>}
        <div className="toolbar">
          <Button disabled={unavailable} onClick={() => onDiscoverModels(generationModel)}>Reload models</Button>
          <Button type="primary" disabled={unavailable || !generationModel || !generationModels || generationModels.model !== generationModel || !generationModels.thinkingLevels.includes(generationThinking) || !generationModels.models.some(model => `${model.provider}/${model.id}` === generationModel && (!generationModels.requiresImages || model.images))} onClick={() => {
            const model = generationModels?.models.find(model => `${model.provider}/${model.id}` === generationModel);
            if (model) onRetry({ model: { provider: model.provider, id: model.id }, thinking: generationThinking });
          }}>Retry with selected model</Button>
        </div>
      </details>
      <Button disabled={unavailable} onClick={() => onRetry()}>Retry same model</Button>
    </>}
    {result.state === 'complete' && <><p className="muted">{result.released
      ? 'Saved and released under Automatic permission. Scheduler, workspace and dependency checks still apply.'
      : 'Saved and held from execution, including Automatic mode. Approve each ticket revision to release its hold.'}</p><div className="agent-ticket-links">{result.tickets.map(ticket => <Link key={ticket.id} to={`${ticketListPath}/tickets/${encodeURIComponent(ticket.id)}`}>{ticket.id}{ticket.title ? ` · ${ticket.title}` : ''}</Link>)}</div><Link to={ticketListPath}>View tickets</Link></>}
    {(result.state === 'blocked' || result.state === 'interrupted') && result.publicationId && <div className="toolbar"><Button disabled={disabled || !!operation} onClick={() => onInspect(result.publicationId!)}>Inspect recovery</Button>{inspection && <><span>{inspection.safeToResume ? 'Safe to resume' : 'Not safe to resume'} {inspection.reasons.join(' ')}</span>{inspection.safeToResume && <Button disabled={disabled || !!operation} onClick={() => onResume(result.publicationId!)}>Resume same publication</Button>}</>}</div>}
  </>}
    </div>
  </Modal>;
}
