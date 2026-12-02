import { Tag } from 'antd';

/** Status badge for a ticket or run status. */
export default function Status({ value }: { value: string }) { return <Tag className={`badge status-${value}`}>{value.replaceAll('_', ' ')}</Tag>; }
