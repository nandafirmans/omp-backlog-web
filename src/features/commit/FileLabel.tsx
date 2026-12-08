import { createElement } from 'react';
import { FileCodeIcon, FileCssIcon, FileHtmlIcon, FileIcon, FileImageIcon, FileJsIcon, FileJsxIcon, FileLockIcon, FileMdIcon, FilePyIcon, FileRsIcon, FileSqlIcon, FileSvgIcon, FileTsIcon, FileTsxIcon, FileTxtIcon, WarningCircleIcon } from '@phosphor-icons/react';
import type { Icon } from '@phosphor-icons/react';
import type { WorkspaceReview } from '../../../shared/contracts';

const fileIcons: Record<string, Icon> = {
  ts: FileTsIcon, mts: FileTsIcon, cts: FileTsIcon, tsx: FileTsxIcon, js: FileJsIcon, mjs: FileJsIcon, cjs: FileJsIcon, jsx: FileJsxIcon,
  css: FileCssIcon, scss: FileCssIcon, html: FileHtmlIcon, md: FileMdIcon, mdx: FileMdIcon, py: FilePyIcon, rs: FileRsIcon, sql: FileSqlIcon,
  svg: FileSvgIcon, png: FileImageIcon, jpg: FileImageIcon, jpeg: FileImageIcon, gif: FileImageIcon, webp: FileImageIcon, txt: FileTxtIcon,
  json: FileCodeIcon, yaml: FileCodeIcon, yml: FileCodeIcon, toml: FileCodeIcon, lock: FileLockIcon,
};
function fileIcon(name: string): Icon {
  if (/^(package-lock\.json|bun\.lockb?|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock)$/.test(name)) return FileLockIcon;
  return fileIcons[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? FileIcon;
}
/** Git porcelain v1 XY code (renames disabled server-side) as a short label. */
export function statusLabel(code: string): { text: string; tone: string } {
  if (code === '??') return { text: 'New', tone: 'added' };
  if (code.includes('U') || code === 'AA' || code === 'DD') return { text: 'Conflict', tone: 'deleted' };
  if (code.includes('D')) return { text: 'Deleted', tone: 'deleted' };
  if (code.includes('A')) return { text: 'Added', tone: 'added' };
  return { text: 'Modified', tone: 'modified' };
}
type ReviewFile = WorkspaceReview['files'][number];

export default function FileLabel({ file, showFolder }: { file: ReviewFile; showFolder: boolean }) {
  const slash = file.path.lastIndexOf('/');
  const name = file.path.slice(slash + 1);
  const status = statusLabel(file.status);
  return <>
    {createElement(fileIcon(name), { className: 'workspace-review-file-icon', size: 18, 'aria-hidden': true })}
    <span className="workspace-review-path"><span className="workspace-review-name">{name}</span>{showFolder && slash > 0 && <span className="workspace-review-dir">{file.path.slice(0, slash)}</span>}</span>
    <span className={`workspace-review-status status-${status.tone}`} title={`Git status ${file.status}`}>{file.blocked && <WarningCircleIcon size={16} aria-label="Terminal review required" />}{status.text}</span>
  </>;
}
