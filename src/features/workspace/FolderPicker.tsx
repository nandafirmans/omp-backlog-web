import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Modal, Tooltip } from 'antd';
import { ArrowClockwiseIcon, ArrowUpIcon, CaretRightIcon, FolderOpenIcon, FolderPlusIcon, FolderSimpleIcon, HouseLineIcon, InfoIcon, XIcon } from '@phosphor-icons/react';
import type { Repo } from '../../../server/contracts';
import { errorMessage } from '../../../server/errors';
import { jsonRequest, type Execute, type RequestApi } from '../../lib/http';

const encode = encodeURIComponent;

interface FolderListing { path: string; parent: string | null; directories: string[] }
export default function FolderPicker({ api, execute, busy, onClose, onRegistered }: { api: RequestApi; execute: Execute; busy: boolean; onClose: () => void; onRegistered: (id: string) => void }) {
  const [listing, setListing] = useState<FolderListing>();
  const [error, setError] = useState('');
  const [browseError, setBrowseError] = useState<{ path: string; cause: string }>();
  const [loading, setLoading] = useState(true);
  const sequence = useRef(0);
  const browse = useCallback(async (path = '') => {
    const next = ++sequence.current;
    setLoading(true); setError(''); setBrowseError(undefined);
    try { const value = await api<FolderListing>(`/api/folders${path ? `?path=${encode(path)}` : ''}`); if (next === sequence.current) setListing(value); }
    catch (cause) { if (next === sequence.current) setBrowseError({ path, cause: errorMessage(cause) }); }
    finally { if (next === sequence.current) setLoading(false); }
  }, [api]);
  useEffect(() => {
    let cancelled = false;
    const initialSequence = sequence.current;
    void api<FolderListing>('/api/folders').then(value => {
      if (!cancelled && sequence.current === initialSequence) setListing(value);
    }).catch(cause => {
      if (!cancelled && sequence.current === initialSequence) setBrowseError({ path: '', cause: errorMessage(cause) });
    }).finally(() => {
      if (!cancelled && sequence.current === initialSequence) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [api]);
  async function register() {
    if (!listing?.path || loading || browseError || busy) return;
    setError('');
    await execute('Repository registered paused.', async () => {
      try { const repo = await api<Repo>('/api/repos', jsonRequest('POST', { path: listing.path })); onRegistered(repo.id); }
      catch (cause) { setError(errorMessage(cause)); throw cause; }
    });
  }
  return <Modal open className="folder-dialog" title={<span className="icon-heading"><FolderOpenIcon size={16} aria-hidden="true" />Choose a repository<Tooltip title="Only permitted roots are browsable. The backend resolves the real execution directory and detects its Git root."><Button type="text" size="small" aria-label="About folder browsing" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip></span>} width={720} onCancel={onClose} mask={{ closable: false }} footer={<div className="dialog-actions"><Button icon={<XIcon size={16} aria-hidden="true" />} onClick={onClose}>Cancel</Button><Button type="primary" className="primary" icon={<FolderPlusIcon size={16} aria-hidden="true" />} disabled={busy || loading || !!browseError || !listing?.path} onClick={() => void register()}>Register directory</Button></div>}>
    <p className="muted">New projects start paused.</p>
    {error && <p role="alert" className="error-banner">{error}</p>}
    {browseError && <div role="alert" className="error-banner"><p>Could not read {browseError.path || 'permitted roots'}: {browseError.cause}</p><Button icon={<ArrowClockwiseIcon size={16} aria-hidden="true" />} onClick={() => void browse(browseError.path)}>Retry</Button></div>}
    <div className="folder-bar"><Tooltip title="Permitted roots"><Button aria-label="Permitted roots" icon={<HouseLineIcon size={16} aria-hidden="true" />} disabled={loading} onClick={() => void browse()} /></Tooltip><Tooltip title="Parent folder"><Button aria-label="Parent folder" icon={<ArrowUpIcon size={16} aria-hidden="true" />} disabled={loading || !listing?.parent} onClick={() => void browse(listing?.parent ?? '')} /></Tooltip><p className="path folder-path" title={listing?.path}>{listing?.path || 'Permitted roots'}</p></div>
    {loading ? <p role="status">Reading directories…</p> : <ul className="folder-list">{listing?.directories.map(path => <li key={path}><Button onClick={() => void browse(path)}><span className="meta-item"><FolderSimpleIcon size={16} aria-hidden="true" />{path.split('/').filter(Boolean).at(-1) || path}</span><CaretRightIcon size={16} aria-hidden="true" /></Button></li>)}{listing?.directories.length === 0 && <li className="muted">No child folders.</li>}</ul>}
  </Modal>;
}
