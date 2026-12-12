import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import App from './app/App';
import './styles.css';

const router = createBrowserRouter([
  '/', '/settings', '/plan', '/projects/new', '/projects/:repoId',
  '/agent', '/agent/:repoId', '/agent/:repoId/chat', '/agent/:repoId/tickets/:ticketId',
  '/projects/:repoId/tickets/new', '/projects/:repoId/tickets/:ticketId',
  '/projects/:repoId/tickets/new/agent', '/projects/:repoId/review',
  '/runs/:runId', '*',
].map(path => ({ path, Component: App })));

if (location.pathname === '/' && localStorage.getItem('omp-landing-view') === 'Agent') {
  void router.navigate('/agent', { replace: true });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
