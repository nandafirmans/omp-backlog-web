import { describe, expect, test } from 'bun:test';
import { agentPath } from './ViewSwitch';

describe('agentPath', () => {
  test('opens tickets in the chat side pane instead of a separate route', () => {
    expect(agentPath()).toBe('/agent');
    expect(agentPath('repo 1')).toBe('/agent/repo%201');
    expect(agentPath('repo', 'T/1')).toBe('/agent/repo?ticket=T%2F1');
  });
});
