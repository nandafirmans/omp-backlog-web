import { Button, Dropdown } from 'antd';
import { ArchiveIcon, DotsThreeIcon, GearIcon, PencilSimpleIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react';
import type { AgentWorkspaceSummary } from '../../../shared/agent-workspace-contracts';

interface Props {
  workspaces: AgentWorkspaceSummary[];
  currentId?: string;
  showArchived: boolean;
  loading: boolean;
  disabled: boolean;
  onOpen: (id?: string) => void;
  onRename: (item: AgentWorkspaceSummary) => void;
  onArchive: (item: AgentWorkspaceSummary) => void;
  onRemove: (item: AgentWorkspaceSummary) => void;
  onSettings: () => void;
}

/** Saved conversation list; archived chats stay hidden unless shown or currently open. */
export default function ChatHistory({ workspaces, currentId, showArchived, loading, disabled, onOpen, onRename, onArchive, onRemove, onSettings }: Props) {
  return <div className="agent-history">
    <Button block icon={<PlusIcon size={16} aria-hidden="true" />} disabled={disabled} onClick={() => onOpen()}>New chat</Button>
    <nav className="agent-history-list" aria-label="Saved conversations">
      {workspaces.filter(item => showArchived || !item.archived || item.id === currentId).map(item =>
        <div key={item.id} className="agent-history-row">
          <Button type="text" className="agent-history-item" aria-current={item.id === currentId ? 'true' : undefined} disabled={disabled} onClick={() => onOpen(item.id)}>
            {item.title}{item.archived ? ' · Archived' : ''}
          </Button>
          <Dropdown trigger={['click']} menu={{ items: [
            { key: 'rename', label: 'Rename…', icon: <PencilSimpleIcon size={16} aria-hidden="true" />, onClick: () => onRename(item) },
            { key: 'archive', label: item.archived ? 'Restore' : 'Archive…', icon: <ArchiveIcon size={16} aria-hidden="true" />, onClick: () => onArchive(item) },
            { type: 'divider' },
            { key: 'delete', label: 'Delete…', icon: <TrashIcon size={16} aria-hidden="true" />, danger: true, onClick: () => onRemove(item) },
          ] }}><Button type="text" className="agent-history-delete" aria-label={`Options for ${item.title}`} icon={<DotsThreeIcon size={18} weight="bold" aria-hidden="true" />} disabled={disabled} /></Dropdown>
        </div>)}
      {!workspaces.length && <p className="muted">{loading ? 'Loading conversations…' : 'No saved conversations.'}</p>}
    </nav>
    <Button block type="text" icon={<GearIcon size={16} aria-hidden="true" />} onClick={onSettings}>Chat settings</Button>
  </div>;
}
