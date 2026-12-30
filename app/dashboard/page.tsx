import { ArticleStorageNotice } from '@/components/article-storage-notice';
import { DashboardView } from '@/components/dashboard-view';

export default function DashboardPage() {
  return <>
    <ArticleStorageNotice dashboard />
    <DashboardView />
  </>;
}
