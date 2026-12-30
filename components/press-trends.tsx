'use client';

import { useState } from 'react';
import { trendView, type TrendWatch } from '@/lib/press-trends';

type Trend = ReturnType<typeof trendView>;
type Period = Trend['week']['current'];
const articleCount = (p:Period) => p.observed ? p.articles + '건' : '기록 없음';

function Totals({ period:p, label }: { period:Period; label:string }) {
  return <tr>
    <th scope="row">{label}<small>{p.from.slice(5)} ~ {p.to.slice(5)}</small></th>
    <td data-label="기록일">{p.observed}/{p.daily.length}일
      {!!p.partial && <small>일부 {p.partial}일</small>}</td>
    <td data-label="후보"><b>{articleCount(p)}</b></td>
    <td data-label="직접 언급">{p.observed ? p.mentions : '미집계'}</td>
    <td data-label="선정">{p.observed ? p.selected : '미집계'}</td>
    <td data-label="주의">{p.observed ? p.alerts : '미집계'}</td>
    <td data-label="부정 추정 / 분석">{p.assessed ? p.negative + ' / ' + p.assessed : '미분석'}</td>
  </tr>;
}

function DayChart({ period:p }: { period:Period }) {
  const [selected,setSelected] = useState(p.daily.length-1);
  const max = Math.max(1,...p.daily.map(d => d?.articles ?? 0));
  function description(i:number) {
    const date = new Date(Date.parse(p.from) + i * 86_400_000).toISOString().slice(0,10);
    const item = p.daily[i];
    return date + ' · ' + (item ? '후보 ' + item.articles + '건' + (item.partial ? ' · 일부 자료' : '') : '기록 없음');
  }
  return <div className="pt-plot">
    <div className="pt-bars" role="group" aria-label="날짜별 후보 기사">
      {p.daily.map((item,index) => <button type="button" key={index}
        aria-pressed={selected === index} aria-label={description(index)} title={description(index)}
        onClick={() => setSelected(index)} className={!item ? 'pt-missing' : item.partial ? 'pt-partial' : ''}>
        {item && <span style={{height:Math.max(5,item.articles/max*100) + '%'}}/>}
      </button>)}
    </div>
    <div className="pt-axis"><span>{p.from.slice(5)}</span>
      <strong aria-live="polite">{description(selected)}</strong>
      <span>{p.to.slice(5)}</span>
    </div>
  </div>;
}

export function PressTrends({ watch, trends, demo=false }: {
  watch:TrendWatch; trends?:Trend[]; demo?:boolean;
}) {
  const [mode,setMode] = useState<'week'|'month'>('week');
  const file = watch.id.startsWith('file-');
  const local = demo || file;
  const profile = local ? trendView(watch,Date.parse(watch.scan?.at || '') || Date.now()) :
    trends?.find(t => t.id === watch.id);
  if (!profile) return null;
  const {current,previous} = profile[mode];
  const comparison = [profile,...(local ? [] : (trends ?? []).filter(t => t.id !== profile.id &&
    t.asOf === profile.asOf && (t.scope === 'kr' || t.scope === 'kr-news')))];
  const span = current.daily.length;
  const incomplete = comparison.some(t => [t[mode].current,t[mode].previous].some(p => p.missing || p.partial));
  const limited = comparison.some(t => [t[mode].current,t[mode].previous].some(p => p.limited));
  return <details className="pt-panel">
    <summary>주간·월간 추이와 프로필 비교
      <span>최근 {span}일 후보 {articleCount(current)} · {current.observed}일 기록</span>
    </summary>
    <div className="pt-controls">
      <div className="fm-switch" role="group" aria-label="비교 기간">
        <button type="button" aria-pressed={mode === 'week'} onClick={() => setMode('week')}>7일</button>
        <button type="button" aria-pressed={mode === 'month'} onClick={() => setMode('month')}>30일</button>
      </div>
      <span>{profile.asOf} 포함 · 최초 선별일 기준 KST · 전체 권역과 발행 시간</span>
    </div>
    <DayChart period={current} key={profile.id + current.from}/>
    <p className="pt-key">초록은 기록일, 주황은 일부 자료, 빗금은 기록이 없는 날입니다. 막대를 눌러 일별 건수를 확인하세요.</p>
    <table aria-label="프로필별 최근 기간과 직전 기간 비교">
      <thead><tr><th>기간</th><th>기록일</th><th>후보</th><th>직접 언급</th><th>선정</th><th>주의</th><th>부정 추정 / 분석</th></tr></thead>
      {comparison.map(t => <tbody key={t.id}>
        <tr className="pt-name"><th scope="rowgroup" colSpan={7}>
          {t.name} <span>{demo ? '가상 예시' : file ? '파일' : t.scope === 'kr' ? '국내 RSS' : '국내 기사 DB'}</span>
        </th></tr>
        <Totals period={t[mode].current} label={'최근 ' + span + '일'}/>
        <Totals period={t[mode].previous} label={'직전 ' + span + '일'}/>
      </tbody>)}
    </table>
    {incomplete && <p className="pt-note">기록이 없는 날은 0건으로 세지 않습니다. 일부 자료나 수집 공백이 있으면 기간별 합계를 직접 비교하기 어렵습니다.</p>}
    {limited && <p className="pt-note">보관 목록에서 빠진 기사가 있어 일부 날짜에는 누락이나 재집계가 있을 수 있습니다.</p>}
    <p className="pt-key">{local ? '이 자료만 집계합니다.' : comparison.length === 1 ? '다른 국내 프로필을 등록하면 같은 기간의 수치를 함께 볼 수 있습니다.' :
      '프로필마다 검색어와 수집 범위가 다르며 같은 기사도 각 프로필에 포함될 수 있습니다.'}</p>
    <details className="pt-how"><summary>통계 기준과 보관 범위</summary>
      <p>미검수 후보와 검수 선정 기사를 URL별로 셉니다. 주의는 주의 표현이 있는 미검수 기사와 긴급 지정 기사입니다. 부정 추정은 모델이 논조를 분석한 기사 중 부정 가능성을 표시한 건수입니다.</p>
      <p>기록일은 한 번 이상 선별 기록이 남은 날입니다. 기준일은 진행 중일 수 있습니다. 이전 기록을 보관 목록으로 복원한 날도 일부 자료로 표시합니다.</p>
      {!local && <p>날짜별 집계는 최대 60일간 남습니다. 기사 목록에서 빠지면 마지막 집계가 유지되며, 7일 또는 200건 보관 한도를 넘어 같은 기사가 다시 들어오면 새 기사로 잡힐 수 있습니다.</p>}
    </details>
  </details>;
}
