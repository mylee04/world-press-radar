import { ArticleStorageNotice } from '@/components/article-storage-notice';
import { PressWorkspace } from '@/components/press-workspace';
import '../monitor.css';
import './match.css';
import './insights.css';
import './briefings.css';
import './alerts.css';
import './readiness.css';
import './trends.css';
import './learning.css';

export const metadata = {title:'기관별 기사 선별 | World Press Radar'};

export default async function MatchPage({searchParams}:{searchParams:Promise<{scope?:string;demo?:string}>}) {
  const {scope,demo}=await searchParams;
  const domestic=scope!=='world';
  const trial=domestic&&demo==='1';
  return <>
    {!trial&&<ArticleStorageNotice />}
    <PressWorkspace key={trial?'trial':String(domestic)} domestic={domestic} trial={trial} />
  </>;
}
