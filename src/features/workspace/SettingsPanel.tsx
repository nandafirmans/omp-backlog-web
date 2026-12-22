import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Button, Checkbox, Input, InputNumber, Modal, Select, Tooltip } from 'antd';
import { ArrowClockwiseIcon, ArrowCounterClockwiseIcon, BrainIcon, ChatCircleTextIcon, CheckCircleIcon, CoinsIcon, CpuIcon, FloppyDiskIcon, FolderOpenIcon, GaugeIcon, GearSixIcon, InfoIcon, RobotIcon, SlidersIcon, StackIcon, TerminalWindowIcon, TimerIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { useBlocker } from 'react-router';
import type { Settings } from '../../../shared/contracts';
import ModelPicker from '../../components/ModelPicker';
import { errorMessage } from '../../../shared/errors';
import { jsonRequest, type Execute, type RequestApi } from '../../lib/http';
import { checkClaudeCode, executionModels, type ExecutionModels } from '../../lib/api';

export default function SettingsPanel({ settings, api, execute, busy }: { settings: Settings; api: RequestApi; execute: Execute; busy: boolean }) {
  const [draft, setDraft] = useState(settings);
  const [base, setBase] = useState(settings);
  const finiteTokenBudget = useRef(settings.tokenBudget ?? 500000);
  const [modal, modalContext] = Modal.useModal();
  const [roots, setRoots] = useState(settings.roots.join('\n'));
  const [discovery, setDiscovery] = useState<(ExecutionModels & { executable: string; requestedModel: string })>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [claude, setClaude] = useState<{ executable: string; checking?: boolean; version?: string; error?: string }>();
  const sequence = useRef(0);
  const initialSettings = useRef(settings);
  const discover = useCallback(async (executable: string, model: string, resetIncompatible = false) => {
    const next = ++sequence.current;
    setLoading(true); setError('');
    try {
      const result = await executionModels(api, executable, model);
      if (next !== sequence.current) return;
      setDiscovery({ ...result, executable, requestedModel: model });
      if (resetIncompatible) setDraft(current => current.executable === executable && current.model === model && current.thinking && !result.thinkingLevels.includes(current.thinking) ? { ...current, thinking: '' } : current);
    } catch (cause) {
      if (next === sequence.current) setError(errorMessage(cause));
    } finally {
      if (next === sequence.current) setLoading(false);
    }
  }, [api]);
  useEffect(() => {
    const requests = sequence;
    void discover(initialSettings.current.executable, initialSettings.current.model);
    return () => { ++requests.current; };
  }, [discover]);

  const catalogue = discovery?.executable === draft.executable ? discovery : undefined;
  const currentDiscovery = catalogue?.requestedModel === draft.model && !loading && !error ? catalogue : undefined;
  const missingModel = !!draft.model && currentDiscovery?.model === '';
  const modelOptions = [
    { value: '', label: 'OMP configured default' },
    ...(catalogue?.models ?? []).map(model => ({ value: `${model.provider}/${model.id}`, label: `${model.name} · ${model.provider}/${model.id}` })),
  ];
  if (draft.model && !modelOptions.some(option => option.value === draft.model)) modelOptions.push({ value: draft.model, label: `${draft.model} · ${missingModel ? 'not discovered' : 'not verified'}` });
  const thinkingOptions = [
    { value: '', label: 'OMP default' },
    ...(currentDiscovery?.thinkingLevels ?? []).map(level => ({ value: level, label: level })),
  ];
  if (draft.thinking && !thinkingOptions.some(option => option.value === draft.thinking)) thinkingOptions.push({ value: draft.thinking, label: `${draft.thinking} · ${currentDiscovery ? 'unsupported' : 'not verified'}` });
  const executionChanged = draft.executable !== settings.executable || draft.model !== settings.model;
  const modelNeedsDiscovery = !!draft.model && executionChanged && currentDiscovery?.model !== draft.model;
  const thinkingNeedsDiscovery = !!draft.thinking && !currentDiscovery?.thinkingLevels.includes(draft.thinking) && (executionChanged || draft.thinking !== (settings.thinking ?? ''));
  const defaults: Partial<Settings> = { engineeringMode: 'standard', chatEngine: 'omp', claudeExecutable: 'claude' };
  const editableKeys = ['engineeringMode', 'chatEngine', 'claudeExecutable', 'executable', 'model', 'thinking', 'roots', 'timeLimitMinutes', 'tokenBudget', 'maxConcurrentTickets'] as const;
  const stale = editableKeys.some(key => JSON.stringify(settings[key] ?? defaults[key] ?? '') !== JSON.stringify(base[key] ?? defaults[key] ?? ''));
  const chatEngine = draft.chatEngine ?? 'omp';
  const claudeExecutable = draft.claudeExecutable ?? 'claude';
  const claudeInvalid = chatEngine === 'claude' && !claudeExecutable.trim();
  const claudeCheck = claude?.executable === claudeExecutable ? claude : undefined;
  const dirty = chatEngine !== (base.chatEngine ?? 'omp') || claudeExecutable !== (base.claudeExecutable ?? 'claude') || draft.executable !== base.executable || draft.model !== base.model || (draft.thinking ?? '') !== (base.thinking ?? '') || (draft.engineeringMode ?? 'standard') !== (base.engineeringMode ?? 'standard') || draft.timeLimitMinutes !== base.timeLimitMinutes || draft.tokenBudget !== base.tokenBudget || draft.maxConcurrentTickets !== base.maxConcurrentTickets || roots !== base.roots.join('\n');
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  const timeInvalid = !Number.isInteger(draft.timeLimitMinutes) || draft.timeLimitMinutes < 1 || draft.timeLimitMinutes > 1440;
  const tokensInvalid = draft.tokenBudget !== null && (!Number.isInteger(draft.tokenBudget) || draft.tokenBudget < 1 || draft.tokenBudget > 10000000);
  const capacityInvalid = !Number.isInteger(draft.maxConcurrentTickets) || draft.maxConcurrentTickets < 1 || draft.maxConcurrentTickets > 4;

  function changeModel(model: string) {
    setDraft(current => ({ ...current, model }));
    void discover(draft.executable, model, true);
  }
  async function checkClaude() {
    const executable = claudeExecutable;
    const settle = (value: { version?: string; error?: string }) => setClaude(current => current?.executable === executable ? { executable, ...value } : current);
    setClaude({ executable, checking: true });
    try { settle(await checkClaudeCode(api, executable)); } catch (cause) { settle({ error: errorMessage(cause) }); }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!dirty || stale || claudeInvalid || modelNeedsDiscovery || thinkingNeedsDiscovery || timeInvalid || tokensInvalid || capacityInvalid) return;
    if (draft.tokenBudget === null && settings.tokenBudget !== null && !await modal.confirm({ title: 'Remove the workspace cumulative token limit?', autoFocusButton: 'cancel', okText: 'Save uncapped default', cancelText: 'Keep editing', content: <p>New attempts inheriting workspace settings will have no cumulative token cap. Usage and cost may keep growing until the run finishes or another stop condition applies. Ticket-specific caps still override this default. Existing runs keep their recorded limits. Native auto-compaction, the time limit, pause controls and human acceptance remain.</p> })) return;
    await execute('Settings saved. Existing runs are not restarted.', async () => {
      const saved = await api<Settings>('/api/settings', jsonRequest('PATCH', { engineeringMode: draft.engineeringMode ?? 'standard', chatEngine, claudeExecutable: claudeExecutable.trim() || 'claude', executable: draft.executable, model: draft.model, thinking: draft.thinking ?? '', roots: roots.split('\n').map(value => value.trim()).filter(Boolean), timeLimitMinutes: draft.timeLimitMinutes, tokenBudget: draft.tokenBudget, maxConcurrentTickets: draft.maxConcurrentTickets }));
      setBase(saved); setDraft(saved); setRoots(saved.roots.join('\n'));
    });
  }
  return <section id="execution-settings" className="settings-view">
    {modalContext}
    {blocker.state === 'blocked' && <div className="notice" role="alert"><p>Leave execution settings and discard unsaved changes?</p><div className="toolbar"><Button onClick={() => blocker.reset()}>Keep editing settings</Button><Button danger onClick={() => blocker.proceed()}>Discard changes &amp; leave</Button></div></div>}
    <h2 className="icon-heading"><SlidersIcon size={16} aria-hidden="true" />Execution settings<Tooltip title="Defaults for new ticket runs. Existing sessions and your global OMP configuration stay unchanged."><Button type="text" size="small" aria-label="About execution settings" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip></h2>
    <form className="panel settings-form" onSubmit={event => void save(event)}>
      <section className="settings-section" aria-labelledby="settings-agent-heading">
        <div className="settings-section-intro"><h3 id="settings-agent-heading"><RobotIcon size={16} aria-hidden="true" />OMP &amp; model<Tooltip title="Agent and reasoning defaults used across projects. Standard OMP uses native implementation without pstack; OMP + pstack requires its installed capabilities. Existing runs keep their mode and limits."><Button type="text" size="small" aria-label="About OMP and model settings" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip></h3></div>
        <div className="settings-fields">
          <label htmlFor="settings-engineering-mode"><span>Engineering mode</span><Select suffixIcon={<GearSixIcon size={16} aria-hidden="true" />} id="settings-engineering-mode" aria-label="Global engineering mode" value={draft.engineeringMode ?? 'standard'} options={[{ value: 'standard', label: 'Standard OMP' }, { value: 'pstack', label: 'OMP + pstack' }]} disabled={busy} onChange={engineeringMode => { if (engineeringMode === 'standard' || engineeringMode === 'pstack') setDraft(current => ({ ...current, engineeringMode })); }} aria-describedby="settings-engineering-mode-help" /><small id="settings-engineering-mode-help">Used by new attempts unless a ticket overrides it.</small></label>
          <label htmlFor="settings-executable"><span>OMP executable</span><Input suffix={<TerminalWindowIcon size={16} aria-hidden="true" />} id="settings-executable" value={draft.executable} disabled={busy} onChange={event => {
            const executable = event.target.value;
            ++sequence.current;
            setLoading(false); setError('');
            setDraft(current => ({ ...current, executable }));
          }} required /><small>Command on PATH or absolute path.</small></label>
          <ModelPicker model={draft.model} thinking={draft.thinking ?? ''} modelOptions={modelOptions} thinkingOptions={thinkingOptions.map(option => ({ ...option, disabled: !!option.value && !currentDiscovery?.thinkingLevels.includes(option.value) }))} disabled={busy} loading={loading} modelLabel="Model" modelIcon={<CpuIcon size={16} aria-hidden="true" />} modelAriaLabel="Execution model" thinkingLabel="Thinking level" thinkingIcon={<BrainIcon size={16} aria-hidden="true" />} thinkingAriaLabel="Execution thinking level" modelHelp="Search by name or provider." thinkingHelp="Supported levels depend on the model." onModelChange={changeModel} onThinkingChange={thinking => setDraft(current => ({ ...current, thinking }))} />
          <div className="settings-discovery">
            <Button icon={<ArrowClockwiseIcon size={16} aria-hidden="true" />} htmlType="button" disabled={busy || loading || !draft.executable.trim()} onClick={() => void discover(draft.executable, draft.model, executionChanged)}>{error ? 'Retry model discovery' : 'Refresh models'}</Button>
            <span role="status">{loading ? 'Discovering models…' : currentDiscovery ? `${currentDiscovery.models.length} models available${currentDiscovery.model ? '' : '. Pick a model for thinking levels.'}` : 'Refresh to verify this executable.'}</span>
          </div>
          {error && <p role="alert" className="error-banner">Model discovery failed: {error}. Saved settings are unchanged.</p>}
          {missingModel && <p role="alert" className="warning-text">Selected model not in discovered models. Choose a model or OMP configured default.</p>}
          {modelNeedsDiscovery && !missingModel && <p className="warning-text">Refresh models to verify this selection before saving.</p>}
          {thinkingNeedsDiscovery && <p role="alert" className="warning-text">Refresh models to validate this thinking level, or select OMP default.</p>}
          {currentDiscovery && draft.thinking && !currentDiscovery.thinkingLevels.includes(draft.thinking) && !thinkingNeedsDiscovery && <p className="warning-text">Saved thinking level is unsupported by this model. Choose another.</p>}
          <details className="settings-details"><summary>Model discovery &amp; defaults</summary><p>The catalogue uses a restricted profile; custom models and global configuration are not inherited. Credentials stay outside this website. Discovery does not start a ticket run.</p><p>Changing models resets incompatible thinking to OMP default. Explicit thinking applies only to new sessions, not resumed work.</p>{currentDiscovery?.model && <p>Discovery model: <code>{currentDiscovery.model}</code>. The configured execution default can differ.</p>}</details>
        </div>
      </section>
      <section className="settings-section" aria-labelledby="settings-chat-heading">
        <div className="settings-section-intro"><h3 id="settings-chat-heading"><ChatCircleTextIcon size={16} aria-hidden="true" />Chat engine<Tooltip title="Used for chat and for turning a reply into tickets. Ticket runs and reviews always use OMP."><Button type="text" size="small" aria-label="About the chat engine" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip></h3></div>
        <div className="settings-fields">
          <label htmlFor="settings-chat-engine"><span>Chat with</span><Select id="settings-chat-engine" aria-label="Chat engine" value={chatEngine} options={[{ value: 'omp', label: 'OMP' }, { value: 'claude', label: 'Claude Code' }]} disabled={busy} onChange={value => setDraft(current => ({ ...current, chatEngine: value }))} aria-describedby="settings-chat-engine-help" /><small id="settings-chat-engine-help">Applies the next time a chat connects. Ticket runs keep using OMP.</small></label>
          {chatEngine === 'claude' && <>
            <label htmlFor="settings-claude-executable"><span>Claude Code executable</span><Input suffix={<TerminalWindowIcon size={16} aria-hidden="true" />} id="settings-claude-executable" value={claudeExecutable} disabled={busy} status={claudeInvalid ? 'error' : undefined} aria-invalid={claudeInvalid} onChange={event => { const value = event.target.value; setDraft(current => ({ ...current, claudeExecutable: value })); }} required /><small>Command on PATH or absolute path.</small></label>
            <div className="settings-discovery">
              <Button icon={<ArrowClockwiseIcon size={16} aria-hidden="true" />} htmlType="button" disabled={busy || claudeInvalid || !!claudeCheck?.checking} onClick={() => void checkClaude()}>Check sign-in</Button>
              <span role="status">{claudeCheck?.checking ? 'Checking Claude Code…' : claudeCheck?.version ? `Signed in · Claude Code ${claudeCheck.version}` : ''}</span>
            </div>
            {claudeCheck?.error && <p role="alert" className="error-banner">{claudeCheck.error}</p>}
            <p className="settings-safety">Uses your own Claude Code sign-in and counts toward your plan's usage limits. Keep it to your own account. Claude can read project files here but cannot edit them or run commands.</p>
          </>}
        </div>
      </section>
      <section className="settings-section" aria-labelledby="settings-limits-heading">
        <div className="settings-section-intro"><h3 id="settings-limits-heading"><GaugeIcon size={16} aria-hidden="true" />Run limits<Tooltip title="Global capacity and per-run guardrails, not spending limits. Exhaustion requires review and explicit retry. Paused and stopping runs keep their slots; lowering capacity does not stop existing runs. Pausing does not roll back changes."><Button type="text" size="small" aria-label="About run limits" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip></h3></div>
        <div className="settings-fields">
          <label htmlFor="settings-concurrency"><span>Concurrent tickets</span><InputNumber suffix={<StackIcon size={16} aria-hidden="true" />} id="settings-concurrency" type="number" min={1} max={4} step={1} required disabled={busy} status={capacityInvalid ? 'error' : undefined} aria-invalid={capacityInvalid} aria-describedby="settings-concurrency-help" value={Number.isNaN(draft.maxConcurrentTickets) ? null : draft.maxConcurrentTickets} onChange={value => setDraft({ ...draft, maxConcurrentTickets: value ?? NaN })} /><small id="settings-concurrency-help" className={capacityInvalid ? 'warning-text' : undefined}>{capacityInvalid ? 'Enter a whole number from 1 to 4.' : '1–4 across projects; one per project.'}</small></label>
          <div className="form-columns">
            <label htmlFor="settings-time"><span>Time limit (minutes)</span><InputNumber suffix={<TimerIcon size={16} aria-hidden="true" />} id="settings-time" type="number" min={1} max={1440} step={1} required disabled={busy} status={timeInvalid ? 'error' : undefined} aria-invalid={timeInvalid} aria-describedby="settings-time-help" value={Number.isNaN(draft.timeLimitMinutes) ? null : draft.timeLimitMinutes} onChange={value => setDraft({ ...draft, timeLimitMinutes: value ?? NaN })} /><small id="settings-time-help" className={timeInvalid ? 'warning-text' : undefined}>{timeInvalid ? 'Enter a whole number from 1 to 1,440.' : '1–1,440 minutes per run.'}</small></label>
            <label htmlFor="settings-tokens"><span>Token budget</span><InputNumber<number> suffix={<CoinsIcon size={16} aria-hidden="true" />} id="settings-tokens" min={1} max={10000000} step={10000} required={draft.tokenBudget !== null} disabled={busy || draft.tokenBudget === null} placeholder={draft.tokenBudget === null ? 'No cumulative token limit' : undefined} status={tokensInvalid ? 'error' : undefined} aria-invalid={tokensInvalid} aria-describedby="settings-tokens-help" formatter={(value, info) => info.userTyping ? info.input : value === undefined || value === null || String(value) === '' ? '' : Number(value).toLocaleString('en-US')} value={Number.isNaN(draft.tokenBudget) ? null : draft.tokenBudget} onChange={value => setDraft({ ...draft, tokenBudget: value ?? NaN })} /><small id="settings-tokens-help" className={tokensInvalid ? 'warning-text' : undefined}>{tokensInvalid ? 'Enter a whole number from 1 to 10,000,000.' : draft.tokenBudget === null ? 'No cap for new attempts.' : 'Counts input, output and cache tokens.'}</small></label>
          </div>
          <Checkbox checked={draft.tokenBudget === null} disabled={busy} onChange={event => {
            if (event.target.checked && draft.tokenBudget !== null && !tokensInvalid) finiteTokenBudget.current = draft.tokenBudget;
            setDraft(current => ({ ...current, tokenBudget: event.target.checked ? null : finiteTokenBudget.current }));
          }}>No cumulative token limit</Checkbox>
          {draft.tokenBudget === null && <p className="warning-text">No token cap. Time limit and safety gates still apply.</p>}
          <p className="settings-safety">Limits stop work; they never restart it. Each project's completion policy (Human review or Autonomous) determines how tickets reach Done.</p>
          <details className="settings-details"><summary>Pause and restart controls</summary><p>Use Pause all new starts on Projects to prevent new sessions. Pause a selected run separately to interrupt its execution. Saving these settings does neither.</p></details>
        </div>
      </section>
      <section className="settings-section" aria-labelledby="settings-folders-heading">
        <div className="settings-section-intro"><h3 id="settings-folders-heading"><FolderOpenIcon size={16} aria-hidden="true" />Folder access<Tooltip title="Limits which project directories the folder picker can browse. Browsing cannot escape these roots, including through symlinks."><Button type="text" size="small" aria-label="About folder access" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip></h3></div>
        <div className="settings-fields"><label htmlFor="settings-roots"><span className="field-label"><FolderOpenIcon size={16} aria-hidden="true" />Permitted folder roots</span><Input.TextArea id="settings-roots" autoSize={{ minRows: 2, maxRows: 5 }} value={roots} disabled={busy} onChange={event => setRoots(event.target.value)} required spellCheck={false} aria-describedby="settings-roots-help" /><small id="settings-roots-help">One absolute directory per line.</small></label><p className="settings-safety">Not a sandbox: agents keep the OS user's permissions.</p></div>
      </section>
      {stale && <p className="error-banner" role="alert">Saved execution settings changed elsewhere. Your selections are preserved. Load saved settings before saving again.</p>}
      <div className="settings-actions">
        <span role="status" className={dirty ? 'settings-unsaved status-note' : 'muted status-note'}>{dirty ? <WarningCircleIcon size={16} aria-hidden="true" /> : <CheckCircleIcon size={16} aria-hidden="true" />}{busy ? 'Saving settings…' : dirty ? 'Unsaved changes' : 'No unsaved changes'}</span>
        <div className="toolbar"><Button icon={<ArrowCounterClockwiseIcon size={16} aria-hidden="true" />} htmlType="button" disabled={busy || !dirty && !stale} onClick={async () => {
          if (dirty && !await modal.confirm({ title: 'Replace unsaved execution settings?', okText: 'Load saved settings', cancelText: 'Keep editing' })) return;
          setBase(settings); setDraft(settings); setRoots(settings.roots.join('\n'));
          finiteTokenBudget.current = settings.tokenBudget ?? 500000;
          if (draft.executable !== settings.executable || draft.model !== settings.model) void discover(settings.executable, settings.model);
        }}>Load saved settings</Button><Button icon={<FloppyDiskIcon size={16} aria-hidden="true" />} type="primary" htmlType="submit" disabled={busy || !dirty || stale || claudeInvalid || modelNeedsDiscovery || thinkingNeedsDiscovery || timeInvalid || tokensInvalid || capacityInvalid}>Save settings</Button></div>
      </div>
    </form>
  </section>;
}
