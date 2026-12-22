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

const day = 86_400_000;
/** Recency buckets in the style of chat apps: Today, Yesterday, Last 7 days, Older. */
export function recencyGroup(updatedAt: number, now = Date.now()) {
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const midnight = start.getTime();
  if (updatedAt >= midnight) return 'Today';
  if (updatedAt >= midnight - day) return 'Yesterday';
  if (updatedAt >= midnight - 6 * day) return 'Last 7 days';
  return 'Older';
}

/** Saved conversation list; archived chats stay hidden unless shown or currently open. */
export default function ChatHistory({ workspaces, currentId, showArchived, loading, disabled, onOpen, onRename, onArchive, onRemove, onSettings }: Props) {
  const visible = workspaces.filter(item => showArchived || !item.archived || item.id === currentId);
  const groups: [string, AgentWorkspaceSummary[]][] = [];
  for (const item of visible) {
    const label = recencyGroup(item.updatedAt);
    const group = groups.find(entry => entry[0] === label);
    if (group) group[1].push(item); else groups.push([label, [item]]);
  }
  return <div className="agent-history">
    <Button block icon={<PlusIcon size={16} aria-hidden="true" />} disabled={disabled} onClick={() => onOpen()}>New chat</Button>
    <nav className="agent-history-list" aria-label="Saved conversations">
      {groups.map(([label, items]) => <section key={label} className="agent-history-group" aria-label={label}>
        <h3>{label}</h3>
        {items.map(item =>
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
      </section>)}
      {!workspaces.length && <p className="muted">{loading ? 'Loading conversations…' : 'No saved conversations.'}</p>}
    </nav>
    <Button block type="text" icon={<GearIcon size={16} aria-hidden="true" />} onClick={onSettings}>Chat settings</Button>
  </div>;
}
