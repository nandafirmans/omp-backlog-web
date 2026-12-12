import { useEffect } from 'react';
import { Button, Grid, Segmented, Tooltip } from 'antd';
import { KanbanIcon, ListChecksIcon } from '@phosphor-icons/react';
import { useLocation, useNavigate, useNavigationType } from 'react-router';

export function agentPath(repoId?: string, ticketId?: string) {
  if (!repoId) return '/agent';
  return `/agent/${encodeURIComponent(repoId)}${ticketId ? `/tickets/${encodeURIComponent(ticketId)}` : ''}`;
}

export default function ViewSwitch({ repoId, ticketId, runId }: { repoId?: string; ticketId?: string; runId?: string }) {
  const location = useLocation();
  const navigation = useNavigationType();
  const navigate = useNavigate();
  const mobile = Grid.useBreakpoint().md === false;
  const agent = location.pathname === '/agent' || location.pathname.startsWith('/agent/');
  const destination = agent ? 'Classic' : 'Agent';
  const Icon = agent ? KanbanIcon : ListChecksIcon;
  useEffect(() => {
    if (navigation === 'PUSH' && location.state?.landingView) localStorage.setItem('omp-landing-view', location.state.landingView);
  }, [location.state, navigation]);

  function switchView() {
    const chat = location.pathname.endsWith('/tickets/new/agent') || /^\/agent\/[^/]+\/chat$/.test(location.pathname);
    if (chat && repoId) {
      const path = agent ? `/projects/${encodeURIComponent(repoId)}/tickets/new/agent` : `${agentPath(repoId)}/chat`;
      void navigate(path + location.search + location.hash, { state: { landingView: destination } });
      return;
    }
    const path = agentPath(repoId, ticketId);
    const classic = repoId ? path.replace('/agent/', '/projects/') : '/';
    void navigate(agent ? classic : path + (runId ? `?run=${encodeURIComponent(runId)}` : ''), { state: { landingView: destination } });
  }
  return mobile ? <Tooltip title={`Switch to ${destination}`}><Button aria-label={`Switch to ${destination}`} icon={<Icon size={16} aria-hidden="true" />} onClick={switchView} /></Tooltip>
    : <Segmented aria-label="Workspace view" value={agent ? 'Agent' : 'Classic'} options={['Classic', 'Agent']} onChange={switchView} />;
}
