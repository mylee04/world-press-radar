import { ArticleStorageNotice } from '@/components/article-storage-notice';
import { AnalysisWorkspace } from '@/components/analysis-workspace';
import { MonitorScope } from '@/components/monitor-scope';
import '../monitor.css';
import './analysis.css';
import '../match/policy-coverage.css';
import '../match/release-impact.css';

export const metadata={title:'정책 보도와 홍보 성과 | World Press Radar'};
export default async function AnalysisPage({searchParams}:{searchParams:Promise<{kind?:string}>}){
  const release=(await searchParams).kind==='release';
  return <div lang="ko">
    <ArticleStorageNotice/>
    <MonitorScope analysis domestic match/>
    <AnalysisWorkspace key={String(release)} initial={release?'release':'policy'}/>
  </div>;
}
