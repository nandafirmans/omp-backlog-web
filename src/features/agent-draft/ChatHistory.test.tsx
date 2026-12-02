import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AgentWorkspaceSummary } from '../../../shared/agent-workspace-contracts';
import ChatHistory from './ChatHistory';

const chat = (id: string, archived = false): AgentWorkspaceSummary => ({ id, repoId: 'repo', title: `Chat ${id}`, createdAt: 0, updatedAt: 0, archived, version: 1 });
const noop = () => undefined;
const render = (props: Partial<Parameters<typeof ChatHistory>[0]>) => renderToStaticMarkup(<ChatHistory workspaces={[]} showArchived={false} loading={false} disabled={false}
  onOpen={noop} onRename={noop} onArchive={noop} onRemove={noop} onSettings={noop} {...props} />);

describe('ChatHistory', () => {
  test('hides archived chats unless shown or currently open', () => {
    const workspaces = [chat('a'), chat('b', true), chat('c', true)];
    const hidden = render({ workspaces, currentId: 'c' });
    expect(hidden).toContain('Chat a');
    expect(hidden).not.toContain('Chat b');
    expect(hidden).toContain('Chat c · Archived');
    expect(render({ workspaces, showArchived: true })).toContain('Chat b · Archived');
  });

  test('marks the open chat and labels each options menu', () => {
    const html = render({ workspaces: [chat('a'), chat('b')], currentId: 'b' });
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Options for Chat a"');
  });

  test('distinguishes loading from an empty list', () => {
    expect(render({ loading: true })).toContain('Loading conversations…');
    expect(render({})).toContain('No saved conversations.');
  });

  test('disables chat actions but keeps settings reachable while busy', () => {
    const html = render({ workspaces: [chat('a')], disabled: true });
    expect(html.match(/disabled=""/g)).toHaveLength(3);
    expect(html).toContain('Chat settings');
  });
});
