import { useState } from 'react';
import { Input, Modal } from 'antd';
import type { AgentWorkspaceSummary } from '../../../shared/agent-workspace-contracts';

interface Props {
  target: AgentWorkspaceSummary | null;
  onCancel: () => void;
  /** Called with the trimmed, non-empty title. */
  onRename: (target: AgentWorkspaceSummary, title: string) => void;
}

export default function RenameChatModal({ target, onCancel, onRename }: Props) {
  const [value, setValue] = useState(target?.title ?? '');
  const [shown, setShown] = useState(target);
  // Each opening starts from that chat's saved title.
  if (target !== shown) { setShown(target); if (target) setValue(target.title); }
  const next = value.trim();
  const valid = !!next && new Blob([next]).size <= 200;
  const submit = () => { if (target && next) onRename(target, next); };

  return <Modal title="Rename chat" open={!!target} onCancel={onCancel} onOk={submit} okText="Rename" okButtonProps={{ disabled: !valid }} destroyOnHidden>
    <Input aria-label="Chat title" value={value} autoFocus onChange={event => setValue(event.target.value)} onPressEnter={submit} />
  </Modal>;
}
