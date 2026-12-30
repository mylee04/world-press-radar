import { scoreRows } from './press-match';
import { recordRiskRun, type RiskWatch } from './press-risk';

export function exampleWatches(now:number):RiskWatch[]{
  const iso=(minutes:number)=>new Date(now-minutes*60_000).toISOString();
  const fire='가온시 물류센터 화재 발생, 인근 주민 긴급 대피';
  return [true,false].map(kr=>{
    const criteria={name:kr?'가온시 · 국내':'가온시 · 해외',keywords:['가온시','Gaon City'],alerts:[],topics:[],exclusions:[]};
    const titles=kr?[fire,fire,'가온시, 개인정보 유출 의혹에 사실무근 입장','가온시 버스 운행 중단 우려','가온시 화재 예방 훈련']:
      ['Gaon City confirms a data breach affecting parking permits','Bus services restored after flooding in Gaon City'];
    const articles=titles.map((title,i)=>({title,source:kr?['가상일보','예시신문','시민예보','예시방송','가상뉴스'][i]:'Example News',
      url:'https://example.org/'+(kr?'kr':'en')+'/'+i,publicationDatetime:iso(i*23+10),
      sourceCountry:kr?'KR':'GB',country:'KR',language:kr?'ko':'en',snippet:''}));
    const w:RiskWatch={id:kr?'local':'world',auto:true,input:kr?'kr':'rss',revision:1,criteria,
      rows:scoreRows(criteria,articles,new Map(),'keyword-only',[],iso(5)),
      scan:{at:iso(5),model:'keyword-only',input:titles.length,matched:titles.length,excluded:0,partial:kr,feeds:[]}};
    recordRiskRun(w,now-4*60_000,true);
    return w;
  });
}
