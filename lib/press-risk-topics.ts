import { lastChoice, screen, type Screened, type Watch } from './press-match';

export const riskTopics = {
  safety:'안전·재난', cyber:'정보보호', integrity:'청렴·수사·감사',
  finance:'재정·계약', disruption:'서비스·운영 차질', public:'민원·갈등', other:'기타 주의',
} as const;
export type RiskTopic = keyof typeof riskTopics;
export type RiskSignal = {
  category:RiskTopic;
  priority:'high'|'normal'|'low';
  material:boolean;
  reasons:string[];
  direct:boolean;
};

// A topic word only opens a review. Escalation requires a specific consequence
// or action. A search warrant, for example, is not a finding of wrongdoing.
type Rule = {category:RiskTopic; impact?:RegExp; cue:RegExp};
const rules:Rule[] = [
  {
    category:'safety',
    impact:/\d+\s*명(?:이|의)?\s*(?:사망|중상|부상|대피)|인명\s*피해\s*발생|대피(?:령|\s*명령)|긴급\s*대피|주민\s*대피|긴급\s*구조|(?:화재|폭발|붕괴)\s*(?:발생|사고)|\b(?:\d+ (?:dead|injured|killed|evacuated)|evacuation orders?|orders? (?:an? )?evacuation|residents evacuated|triggers? (?:an? )?evacuation|fire breaks out)\b/i,
    cue:/화재|산불|붕괴|침수|대피|안전\s*사고|교통\s*사고|사망(?!률)|폭발\s*사고|유독물\s*유출|火災|火灾|避難|疏散|洪水|\b(?:fires?|wildfires?|flood(?:ing|waters?)?|earthquakes?|explosions?|evacuat(?:e[ds]?|ing|ions?)|casualties|fatalities|collapse[ds]?)\b/i,
  },
  {
    category:'cyber',
    impact:/(?:개인\s*정보|주민\s*정보|고객\s*정보)\s*(?:[\d,.]+\s*[천만억]?\s*(?:여\s*)?(?:건|명)\s*유출|유출\s*(?:확인|발생|사고|됐다))|\b(?:confirms? (?:a )?data breach|data breach (?:affects?|exposes?)|records (?:were )?(?:leaked|exposed)|ransomware shuts down)\b/i,
    cue:/(?:정보|자료|데이터)\s*(?:유출|유실|탈취)|해킹|랜섬웨어|사이버\s*공격|個人情報流出|数据泄露|\b(?:data (?:breach(?:es)?|leaks?)|cyber[- ]?attacks?|ransomware|hacked|hacking)\b/i,
  },
  {
    category:'integrity',
    impact:/압수\s*수색|구속\s*기소|(?:수사|감사)\s*착수|유죄\s*확정|\b(?:indicted|raided|police raid|launch(?:es|ed) (?:an? )?investigation|search warrant executed)\b/i,
    cue:/비리|특혜|뇌물|횡령|배임|입찰\s*담합|직권\s*남용|부정\s*청탁|감사원\s*(?:조사|감사)|(?:경찰|검찰)\s*수사|기소|捜査|贿赂|\b(?:investigat(?:es?|ion)|bribery|fraud|corruption|embezzlement|bid[- ]rigging|misconduct)\b/i,
  },
  {
    category:'finance',
    impact:/채무\s*불이행|파산\s*신청|보조금\s*환수\s*결정|계약\s*해지\s*통보|\b(?:files? for bankruptcy|defaults? on debt|contract terminated)\b/i,
    cue:/재정\s*(?:위기|적자)|세수\s*(?:부족|결손)|예산\s*(?:삭감|낭비|초과)|공사비\s*미지급|계약\s*해지|财政赤字|\b(?:budget (?:cuts?|deficit|shortfall)|insolvency|bankruptcy|cost overruns?|contract cancellation)\b/i,
  },
  {
    category:'disruption',
    impact:/(?:운행|공급|서비스)\s*전면\s*중단|대규모\s*(?:정전|단수)|전산망\s*(?:마비|먹통)|\b(?:citywide (?:power )?outage|all (?:trains|services) suspended|mass blackout)\b/i,
    cue:/(?:운행|공급|접수|서비스)\s*(?:중단|차질|장애)|(?<![가-힣])정전(?!\s*협정)|단수\s*(?:사태|발생)|교통\s*통제|파업|停電|停电|停运|\b(?:outages?|blackouts?|service (?:disruption|interruption|suspended)|transit strike|transport shutdown)\b/i,
  },
  {
    category:'public',
    cue:/민원\s*(?:폭주|급증|쇄도)|불편\s*호소|반발|논란|비판|항의|집단\s*행동|갈등|抗議|抗议|\b(?:backlash|criticism|controversy|protests?|complaints?)\b/i,
  },
];

function topicEvidence(text:string) {
  // Prefer specific impact over a generic topic elsewhere in a headline.
  for (const field of ['impact','cue'] as const) {
    for (const rule of rules) {
      const phrase=rule[field]?.exec(text)?.[0];
      if (phrase) return {category:rule.category,phrase,impact:field==='impact'};
    }
  }
  return null;
}

const routine=/예방|대비\s*(?:태세|점검|교육|훈련)|훈련|모의\s*연습|캠페인|(?:안전|대응|대피|방재|구조|청렴)\s*교육|수상(?!한|버스)|표창|우수\s*(?:사례|기관)|演習|訓練|演练|\b(?:drills?|exercises?|simulations?|training|prevention|preparedness|awards?|workshops?)\b/i;
const duringExercise=/(?:훈련|교육)\s*(?:중|도중)|\bduring (?:an? )?(?:\w+ ){0,3}(?:drill|training|exercise)\b/i;
const qualifiers:[string,RegExp][] = [
  ['부인·부정 표현',/사실\s*무근|부인|반박|오보|(?<![\d,.])0\s*(?:명|건)|안\s*(?:해|했)|오인\s*신고|아니|아님|없(?:다|어|음|었|는)|무혐의|불기소|않(?:았|아|은|는)|미발생|未发生|否认|\b(?:no|not|never|without|den(?:y|ies|ied|ial)|refut(?:e[ds]?|ing)|false alarm|debunked|unfounded)\b|n['’]t\b/i],
  ['수습·종결 표현',/정상화|운행\s*재개|복구\s*(?:완료|마쳐|됐다|돼|했다)|해제|진압|진화\s*(?:완료|됐다|돼|했다)|수습\s*완료|종결|해결|復旧|\b(?:resolved|restored|lifted|reopened|recovered|resumed|extinguished|all clear|charges dropped)\b/i],
  ['의혹·예상 표현',/의혹|의심|우려|위험|가능성|경고|대비|가상|검토|예정|가정|전망|미확인|정황|\?|\b(?:may|might|could|would|plans?|planned|scheduled|possible|potential|alleg(?:ed|edly|ations?)|suspected|rumou?rs?|unconfirmed|risk of|fears?|if)\b/i],
];

export function riskSignals(watch:Watch,row:Screened):RiskSignal|null {
  const choice=lastChoice(row);
  const {match}=row;
  if (choice==='exclude'||choice==='mute') return null;
  if (choice==='reset' && (match.kind==='exclude'||match.learned==='mute')) return null;

  const urgent=choice==='priority';
  const title=row.article.title.slice(0,1000).normalize('NFKC').replace(/\s+/g,' ');
  // Avoid 화재 inside 문화재, 수사 in 우수사례 and ordinary service announcements.
  const text=title.replace(/문화재|우수\s*사례|민원\s*(?:실|창구|서비스)|긴급\s*복지|감사패/g,' ');
  const evidence=topicEvidence(text);
  const practice=routine.exec(title)?.[0];
  const simulated=practice && !(evidence?.impact && duringExercise.test(title));
  if (simulated && !urgent) return null;

  // Recheck the title with the profile's own spelling and boundary rules.
  // Stored hit, topic and tone can include a snippet that is no longer held.
  const visible=screen(watch.criteria,{...row.article,title,snippet:''},new Map());
  const term=visible.urgent || match.urgent;
  const key=term.normalize('NFKC').toLowerCase();
  const masked=title.toLowerCase().includes(key) && !text.toLowerCase().includes(key);
  const alert=masked?'':term;
  const negative=row.model!=='keyword-only' && match.tone==='부정 가능성';
  if (!urgent && !evidence && !alert && !negative) return null;

  // The general screener permits long substring hits. For direct attribution,
  // keep a Latin name like Gunpo separate from Gunpower.
  const wholeName=!/^[a-z0-9 ]+$/i.test(visible.hit) ||
    new RegExp('\\b'+visible.hit+'\\b','i').test(title);
  const direct=!!visible.hit && wholeName && !watch.criteria.context?.includes(visible.hit);
  const reasons:string[]=[];
  if (urgent) reasons.push('담당자 긴급 지정');
  reasons.push(direct?'제목 검색어 · '+visible.hit:visible.context?'지역·정책 단서 · '+visible.context:'제목에서 대상 직접 확인 필요');
  if (evidence) reasons.push('제목 표현 · '+evidence.phrase.slice(0,80));
  if (alert && alert!==evidence?.phrase) reasons.push((visible.urgent?'제목 주의어 · ':'선별 당시 주의어 · ')+alert);
  if (negative) reasons.push('선별 당시 논조 추정 · 부정 가능성');

  const against=visible.against || match.against;
  const qualifier=qualifiers.find(([,pattern])=>pattern.test(title));
  if (against) reasons.push('제외 표현 · '+against);
  if (simulated) reasons.push('예방·훈련·포상 문맥 · '+practice);
  if (qualifier) reasons.push(qualifier[0]+' · '+qualifier[1].exec(title)![0]);

  const caution=!!(qualifier || simulated || against);
  const material=direct && !!evidence?.impact && !caution;
  const priority=urgent || material?'high':
    caution?'low':evidence?.impact || (direct && (evidence || visible.urgent))?'normal':'low';
  return {category:evidence?.category??'other',priority,material,reasons,direct};
}
