import { useEffect } from 'react';
import { Button, Grid, Segmented, Tooltip } from 'antd';
import { ChatsCircleIcon, KanbanIcon } from '@phosphor-icons/react';
import { useLocation, useNavigate, useNavigationType } from 'react-router';

export function agentPath(repoId?: string, ticketId?: string) {
  if (!repoId) return '/agent';
  // Tickets open in the side pane via a query parameter so the chat stays mounted.
  return `/agent/${encodeURIComponent(repoId)}${ticketId ? `?ticket=${encodeURIComponent(ticketId)}` : ''}`;
}

export default function ViewSwitch({ repoId, ticketId, runId }: { repoId?: string; ticketId?: string; runId?: string }) {
  const location = useLocation();
  const navigation = useNavigationType();
  const navigate = useNavigate();
  const mobile = Grid.useBreakpoint().md === false;
  const agent = location.pathname === '/agent' || location.pathname.startsWith('/agent/');
  const destination = agent ? 'Classic' : 'Agent';
  const Icon = agent ? KanbanIcon : ChatsCircleIcon;
  useEffect(() => {
    if (navigation === 'PUSH' && location.state?.landingView) localStorage.setItem('omp-landing-view', location.state.landingView);
  }, [location.state, navigation]);

  function switchView() {
    const selected = ticketId ?? new URLSearchParams(location.search).get('ticket') ?? undefined;
    if (!agent && repoId && location.pathname.endsWith('/tickets/new/agent')) {
      void navigate(agentPath(repoId) + location.search + location.hash, { state: { landingView: destination } });
      return;
    }
    const classic = repoId ? `/projects/${encodeURIComponent(repoId)}${selected ? `/tickets/${encodeURIComponent(selected)}` : ''}` : '/';
    const next = agentPath(repoId, selected);
    void navigate(agent ? classic : next + (runId && selected ? `&run=${encodeURIComponent(runId)}` : ''), { state: { landingView: destination } });
  }
  return mobile ? <Tooltip title={`Switch to ${destination}`}><Button aria-label={`Switch to ${destination}`} icon={<Icon size={16} aria-hidden="true" />} onClick={switchView} /></Tooltip>
    : <Segmented aria-label="Workspace view" value={agent ? 'Agent' : 'Classic'} options={['Classic', 'Agent']} onChange={switchView} />;
}
