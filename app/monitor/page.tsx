import { ArticleStorageNotice } from '@/components/article-storage-notice';
import { MonitorPortal } from '@/components/monitor-portal';
import './monitor.css';

export const metadata = { title: '외신 검수실 | World Press Radar' };

export default function MonitorPage() {
  return <>
    <ArticleStorageNotice />
    <MonitorPortal />
  </>;
}
