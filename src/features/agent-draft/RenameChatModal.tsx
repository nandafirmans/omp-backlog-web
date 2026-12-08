import { useRef, useState } from 'react';
import type { InputRef } from 'antd';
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
  const input = useRef<InputRef>(null);
  // Each opening starts from that chat's saved title.
  if (target !== shown) { setShown(target); if (target) setValue(target.title); }
  const next = value.trim();
  const valid = !!next && new Blob([next]).size <= 200;
  const submit = () => { if (target && next) onRename(target, next); };

  return <Modal title="Rename chat" open={!!target} onCancel={onCancel} onOk={submit} okText="Rename" okButtonProps={{ disabled: !valid }} destroyOnHidden
    // The dialog focuses its close button on open, overriding autoFocus.
    afterOpenChange={open => { if (open) input.current?.focus(); }}>
    <Input ref={input} aria-label="Chat title" value={value} onChange={event => setValue(event.target.value)} onPressEnter={submit} />
  </Modal>;
}
