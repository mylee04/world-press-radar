import { ArticleStorageNotice } from '@/components/article-storage-notice';
import { MonitorScope } from '@/components/monitor-scope';
import { RiskWorkspace } from '@/components/risk-workspace';
import '../monitor.css';
import '../match/radar-import.css';
import './risk.css';

export const metadata={title:'국내외 위험 보도 검수 | World Press Radar'};

export default function RiskPage(){
  return <div lang="ko">
    <ArticleStorageNotice/>
    <MonitorScope domestic match risk/>
    <RiskWorkspace/>
  </div>;
}
