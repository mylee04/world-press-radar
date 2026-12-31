import { groupForeignStories } from './foreign-stories';
import { lastChoice, selectedRow, type Screened } from './press-match';

// Prefer visible title evidence. Never assign the model's nearest topic by default.
const subjects: [string, RegExp][] = [
  ['재난·안전', /대피|화재|침수|폭설|붕괴|폭우|산불|안전|재난|사고|지진|사망|유출/g],
  ['교통·도로', /버스|철도|지하철|환승|막차|교통|도로|정류장|보행로|통행|주차/g],
  ['의정·예산', /의회|예산|조례|행정감사|시정질문|추경/g],
  ['주거·도시정비', /재건축|재개발|주택|아파트|도시정비|신도시|주거|전세/g],
  ['지역경제', /전통시장|소상공인|상권|일자리|지역화폐|고용|창업/g],
  ['복지·교육', /복지|돌봄|어르신|보육|교육|장학|보건|의료|장애인/g],
  ['문화·관광', /축제|문화|공연|관광|전시회|체육|도서관/g],
  ['환경', /미세먼지|폐기물|쓰레기|수질|탄소|녹지|환경오염/g],
];

export function articleTopic(row: Screened) {
  const { article, match, model } = row;
  const title = article.title.normalize('NFKC').replace(/\s/g, '');
  let topic = '미분류', terms: string[] = [];
  for (const [label, pattern] of subjects) {
    const found = [...new Set(title.match(pattern))];
    if (found.length > terms.length) { topic = label; terms = found; }
  }
  const modeled = !!model && model !== 'keyword-only';
  let basis = terms.length ? '제목 · ' + terms.join(', ') : '';
  if (!terms.length && modeled && match.topic && match.similarity !== null && match.similarity >= 0.56) {
    topic = match.topic;
    basis = '모델 유사도 ' + match.similarity.toFixed(2);
  }
  return { topic, basis };
}

function signals(row: Screened) {
  const { match, model } = row;
  const { topic, basis } = articleTopic(row);
  const modeled = !!model && model !== 'keyword-only';
  const assessed = modeled && ['긍정 가능성','부정 가능성','판정 유보'].includes(match.tone);
  const negative = assessed && match.tone === '부정 가능성';
  const priority = lastChoice(row) === 'priority';
  const confirmed = selectedRow(row);
  const confidence = confirmed ? '검수 선정' : match.kind === 'candidate' && match.hit ? '직접 일치' : '확인 필요';
  // The score orders work only. It is not a probability.
  const rank = Number(priority)*16 + Number(!!match.urgent)*8 + Number(negative)*4 +
    Number(confirmed)*2 + Number(!!match.hit);
  return { row, topic, basis, confidence, assessed, negative, priority, rank };
}

export function pressInsights(rows: readonly Screened[], demo = false) {
  const stories = groupForeignStories(rows.map(row => ({...row.article, row}))).map(group => {
    const items = group.members.map(member => signals(member.row)).sort((a,b) => b.rank - a.rank);
    const lead = items[0];
    return {
      lead, items, topic: lead.topic,
      mention: items.some(i => i.row.match.hit),
      alert: items.some(i => i.row.match.urgent),
      priority: items.some(i => i.priority),
      assessed: items.some(i => i.assessed),
      negative: items.some(i => i.negative),
    };
  }).sort((a,b) => b.lead.rank - a.lead.rank);
  const counts = new Map<string, number>();
  for (const { topic } of stories) counts.set(topic, (counts.get(topic) || 0) + 1);
  const topics = [...counts].sort((a,b) => b[1] - a[1]);
  const mentions = stories.filter(s => s.mention).length;
  const alerts = stories.filter(s => s.alert).length;
  const priority = stories.filter(s => s.priority).length;
  const assessed = stories.filter(s => s.assessed).length;
  const negative = stories.filter(s => s.negative).length;
  const top = topics.filter(([label]) => label !== '미분류').slice(0,2);
  const draft = [
    (demo ? '[가상 예시] ' : '[검토용] ') + '후보 기사 ' + rows.length + '건을 ' + stories.length + '개 보도 묶음으로 정리했습니다.',
    top.length ? '주요 주제는 ' + top.map(([label,n]) => '‘' + label + '’ ' + n + '개').join(', ') + '입니다.' : '',
    '검색어가 직접 나온 묶음은 ' + mentions + '개, 주의 표현이 나온 묶음은 ' + alerts + '개입니다.',
    priority ? '검수자가 긴급으로 지정한 묶음은 ' + priority + '개입니다.' : '',
    assessed ? '모델이 논조를 분석한 ' + assessed + '개 중 ' + negative + '개에서 부정 가능성을 감지했습니다.' : '논조 분석 결과는 없습니다.',
    alerts || negative || priority ? '원문에서 대상 기관과의 관련성 및 사실관계를 먼저 확인하세요.' : '',
  ].filter(Boolean).join(' ');
  return { stories, topics, mentions, alerts, priority, assessed, negative, draft };
}
