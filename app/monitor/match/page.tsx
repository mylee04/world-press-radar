import { ArticleStorageNotice } from '@/components/article-storage-notice';
import { PressWorkspace } from '@/components/press-workspace';
import '../monitor.css';
import '../evaluation.css';
import './match.css';

export const metadata = {title:'기관별 기사 선별 | World Press Radar'};

export default function MatchPage() {
  return <>
    <ArticleStorageNotice />
    <PressWorkspace />
  </>;
}
