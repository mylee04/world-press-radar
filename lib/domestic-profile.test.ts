import assert from 'node:assert/strict';
import { test } from 'node:test';
import { domesticPresets } from './domestic-profile';
import { parseCriteria, screen, screeningTexts, scoreRows, type Watch } from './press-match';
import { visibleWatches, rssAllowed } from './press-service';
import { groupForeignStories } from './foreign-stories';
import { domesticSample } from './domestic-desk';

const gunpo=parseCriteria(domesticPresets[0]);
const fixture=domesticSample().entries[0].article;
function match(title:string) {
  const vectors=new Map([[title,[1,0]],[gunpo.topics[0],[1,0]]]);
  return screen(gunpo,{...fixture,title,snippet:''},vectors);
}

test('Korean location evidence distinguishes a local issue from similar policies in other places',()=>{
  assert.equal(match('군포시 의회에서 지원안 검토').hit,'군포시의회');
  assert.equal(match('경기 군포시 교통 통제').kind,'candidate');
  assert.equal(match('산본역 공사 지연에 주민 반발').kind,'review');
  assert.equal(match('산본역 공사 지연에 주민 반발').urgent,'반발');
  assert.equal(match('부산시의회, 노후 공동주택 정비 예산 심의').kind,'exclude');
  assert.equal(match('육군포병 연합훈련').kind,'exclude');
  assert.equal(match('군포 출신 가수의 새 음반').kind,'exclude');
  assert.equal(match('산본역 귀가 불편').context,'산본역');
  assert.throws(()=>parseCriteria({...gunpo,context:Array(41).fill('시청')}));
});

test('Korean wire labels do not split reposts but figures and negations do',()=>{
  const article=(i:number,title:string)=>({...fixture,url:'https://example.org/'+i,title});
  const rows=[
    article(1,'군포시, 공동주택 보수 공사에 12억 원 지원'),
    article(2,'[종합] 군포시 공동주택 보수공사에 12억원 지원'),
    article(3,'군포시, 공동주택 보수 공사에 13억 원 지원'),
    article(4,'군포시, 공동주택 보수 공사에 12억 원 지원 보류'),
  ];
  const groups=groupForeignStories(rows);
  assert.equal(groups.length,3);
  assert.deepEqual(groups.flatMap(g=>g.members).map(x=>x.url).sort(),rows.map(r=>r.url));
});

test('domestic views preserve old profiles and enforce existing private-source permissions',()=>{
  const all:Watch[]=(['rss','news','kr','kr-news'] as const).map(input=>({
    input,id:input,criteria:gunpo,revision:1,auto:false,rows:[],
  }));
  assert.deepEqual(visibleWatches(all,'kr').map(w=>w.id),['kr','kr-news']);
  assert.deepEqual(visibleWatches(all,'world').map(w=>w.id),['rss','news']);
  assert.equal(visibleWatches(all,null).length,4);
  const admin={tokenHash:'fixture',tenant:null,maxLimit:100,roles:new Set<'admin'|'read'>(['admin','read'])};
  assert.equal(rssAllowed(admin),true);
  assert.equal(rssAllowed({...admin,allowedSources:['A']}),false);
  assert.equal(rssAllowed({...admin,roles:new Set(['read'])}),false);
});

test('keyword-only sources bypass embedding, feedback and accidental same-title vectors',()=>{
  const title='군포시 문화 행사';
  const article={...fixture,title,snippet:'',source:'한국일보',url:'https://www.hankookilbo.com/News/Read/A'};
  const vectors=new Map([[title,[1,0]],[gunpo.topics[0],[1,0]]]);
  const [row]=scoreRows(gunpo,[article],vectors,'model',[],new Date().toISOString());
  assert.equal(row.match.similarity,null);
  assert.equal(row.model,'keyword-only');
  assert.equal(row.match.kind,'candidate');
  row.decisions.push({choice:'follow',at:row.at,reviewer:'test',reason:''});
  assert.ok(!screeningTexts(gunpo,[article],[row]).includes(title));
});
