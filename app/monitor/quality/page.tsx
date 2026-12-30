import { ArticleStorageNotice } from '@/components/article-storage-notice';
import { MonitorScope } from '@/components/monitor-scope';
import { PressQuality } from '@/components/press-quality';
import '../monitor.css';
import './quality.css';
import './clipping.css';
import './broadcast.css';

export const metadata={title:'기사 선별과 납품 검증 | World Press Radar'};
export default function QualityPage(){
  return <div lang="ko"><ArticleStorageNotice/><MonitorScope domestic match quality/><PressQuality/></div>;
}
