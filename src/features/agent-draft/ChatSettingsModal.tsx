import { Button, Checkbox, Modal } from 'antd';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { AgentWorkspace } from '../../../shared/agent-workspace-contracts';

interface Props {
  open: boolean;
  onClose: () => void;
  workspace?: AgentWorkspace;
  showArchived: boolean;
  onShowArchivedChange: (show: boolean) => void;
  refreshDisabled: boolean;
  onRefresh: () => void;
}

export default function ChatSettingsModal({ open, onClose, workspace, showArchived, onShowArchivedChange, refreshDisabled, onRefresh }: Props) {
  return <Modal title="Chat settings" open={open} onCancel={onClose} footer={null} width={720} styles={{ body: { maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto' } }}>
    <div className="agent-workspace-options">
      <p className="muted">Discuss your project. Create tickets from an assistant response when ready; saved tickets stay held until you explicitly approve them for execution.</p>
      <Checkbox checked={showArchived} onChange={event => onShowArchivedChange(event.target.checked)}>Show archived</Checkbox>
      <Button disabled={refreshDisabled} onClick={onRefresh}>Refresh chats</Button>
      {workspace && (workspace.planRevisions.length > 0 || workspace.proposalSets.length > 0 || workspace.ticketMarkdown) && <details className="agent-safety-help"><summary>Saved historical records</summary>
        <p className="muted">Read-only records. Create new tickets from a completed chat response.</p>
        {workspace.planRevisions.map((revision, index) => <details key={revision.id}><summary>Plan revision {index + 1} · {new Date(revision.createdAt).toLocaleString()}</summary><Markdown remarkPlugins={[remarkGfm]} skipHtml>{revision.markdown}</Markdown></details>)}
        {workspace.proposalSets.map(set => <details key={set.id}><summary>{set.payload.proposals.length} saved proposals · {new Date(set.createdAt).toLocaleString()}</summary>{set.payload.proposals.map(proposal => <details key={proposal.key}><summary>{proposal.title}</summary><pre>{proposal.description}</pre></details>)}</details>)}
        {workspace.ticketMarkdown && <details><summary>Saved ticket text</summary><pre>{workspace.ticketMarkdown}</pre></details>}
      </details>}
      <details className="agent-safety-help"><summary>Process &amp; context limits</summary><p>Sending connects automatically. Leaving stops the owned child; saved discussion remains. No turn is replayed automatically. The process is capability-restricted, not an OS sandbox.</p><p>Only bounded recent text and plan context are supplied to new turns. Staged files live only in this tab until sent; reload requires reattaching their bytes.</p></details>
    </div>
  </Modal>;
}
