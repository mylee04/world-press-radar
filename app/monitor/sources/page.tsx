import { MonitorScope } from '@/components/monitor-scope';
import { DomesticCoverage } from '@/components/domestic-coverage';
import '../monitor.css';
import './sources.css';

export const metadata={title:'국내 매체 대조 | World Press Radar'};

export default function SourcesPage() {
  return <div lang="ko">
    <MonitorScope domestic sources/>
    <DomesticCoverage/>
  </div>;
}
