import { ArticleStorageNotice } from '@/components/article-storage-notice';
import { MonitorPortal } from '@/components/monitor-portal';
import './monitor.css';

export const metadata = { title: '언론 모니터링 검수실 | World Press Radar' };

export default async function MonitorPage({searchParams}:{searchParams:Promise<{scope?:string}>}) {
  const domestic=(await searchParams).scope!=='world';
  return <>
    <ArticleStorageNotice />
    <MonitorPortal domestic={domestic} />
  </>;
}
