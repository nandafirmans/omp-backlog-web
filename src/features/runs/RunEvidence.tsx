import type { Ref } from 'react';
import { Button, Tag, Tooltip } from 'antd';
import { InfoIcon, SealCheckIcon, ShieldCheckIcon } from '@phosphor-icons/react';
import type { RunSummary } from '../../../shared/contracts';

interface Props {
  run: RunSummary;
  criteria?: string[];
  firstUnresolvedRef?: Ref<HTMLElement>;
  sectionClass?: string;
}

export default function RunEvidence({ run, criteria, firstUnresolvedRef, sectionClass = 'detail-section' }: Props) {
  const firstUnresolved = firstUnresolvedRef && run.verification?.find(receipt => receipt.outcome !== 'passed');
  return <>
    <section className={sectionClass}><h3><SealCheckIcon size={16} aria-hidden="true" />Acceptance evidence<Tooltip title="Agent claims, not independent verification. Review every criterion before accepting this revision."><Button type="text" size="small" aria-label="About acceptance evidence" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip></h3>
      {!!criteria?.length && <details className="run-record"><summary>Requirements · {criteria.length} criteria</summary><ol className="criteria-list">{criteria.map((criterion, i) => <li key={`${i}-${criterion}`}>{criterion}</li>)}</ol></details>}
      {run.evidence.length ? <div className="run-records">{run.evidence.map((item, i) => <details className="run-record" key={i}><summary><span className="run-record-index">{i + 1}.</span> {item.split('\n').find(line => line.trim()) || 'Recorded evidence'}</summary><p className="run-record-body evidence-prose">{item}</p></details>)}</div> : <p className="muted">No agent evidence recorded.</p>}
    </section>
    <section className={sectionClass}><h3><ShieldCheckIcon size={16} aria-hidden="true" />Verification receipts<Tooltip title="Outcomes, commands and recipes are agent-reported. The host records receipt time and artifact hash, not whether a check ran or is correct."><Button type="text" size="small" aria-label="About verification receipts" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip></h3>
      {run.verification?.length ? <div className="run-records">{run.verification.map(receipt => <details className="run-record" key={receipt.id}>
        <summary ref={receipt.id === firstUnresolved?.id ? firstUnresolvedRef : undefined}><Tag className={`run-outcome run-outcome-${receipt.outcome}`}>{receipt.outcome.replaceAll('_', ' ')}</Tag> {receipt.criterion}</summary>
        <div className="run-record-body"><p>{receipt.feature} → {receipt.entryPoint}</p><pre tabIndex={0}>{receipt.method}{'\n'}{receipt.details}</pre><p>Recipe (reported): {receipt.recipe}</p><small>Run {receipt.runId} · revision {receipt.revision} · recorded {new Date(receipt.recorded).toLocaleString()}</small>{receipt.artifact && <p><a href={`/api/runs/${encodeURIComponent(run.id)}/proof/${encodeURIComponent(receipt.artifact.id)}`} download>{receipt.artifact.name}</a> · {receipt.artifact.size} bytes · SHA-256 <code>{receipt.artifact.sha256}</code></p>}</div>
      </details>)}</div> : <p className="muted">No structured receipts. Legacy text evidence is unverified.</p>}
    </section>
  </>;
}
