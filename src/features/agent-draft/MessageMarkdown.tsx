import { memo } from 'react';
import Markdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import ChatCodeBlock from './ChatCodeBlock';

/** Memoized so typing in the composer does not re-parse every message. */
const MessageMarkdown = memo(function MessageMarkdown({ text, attachmentBase }: { text: string; attachmentBase?: string }) {
  return attachmentBase === undefined
    ? <Markdown remarkPlugins={[remarkGfm]} skipHtml components={{ img: ({ alt }) => <span>Image: {alt || 'attachment'}</span> }}>{text}</Markdown>
    : <Markdown remarkPlugins={[remarkGfm]} skipHtml urlTransform={url => url.startsWith('attachments/') ? `${attachmentBase}/${url.slice('attachments/'.length)}` : defaultUrlTransform(url)} components={{ pre: ChatCodeBlock, img: ({ src, alt }) => <a href={typeof src === 'string' ? src : undefined}>Image: {alt || 'attachment'}</a> }}>{text}</Markdown>;
});

export default MessageMarkdown;
