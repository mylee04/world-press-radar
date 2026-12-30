import { writeFile } from 'node:fs/promises';
import { domesticSample } from '../lib/domestic-desk';
import { domesticPresets } from '../lib/domestic-profile';
import { scoreRows, screeningTexts } from '../lib/press-match';
import { embed } from '../lib/press-vectors';

const criteria=domesticPresets[0];
const articles=domesticSample().entries.map(({article})=>({...article,snippet:''}));
const decoys=['군포 출신 배우, 신작 영화로 복귀','부산시의회, 노후 공동주택 정비 예산 심의','육군포병 부대 합동훈련 실시'];
decoys.forEach((title,index)=>articles.push({...articles[0],title,source:'예시 전국일보',
  publicationDatetime:'2026-12-30T09:00:00+09:00',url:'https://example.org/domestic/extra/'+index}));
const {vectors,model}=await embed(screeningTexts(criteria,articles,[]));
const rows=scoreRows(criteria,articles,vectors,model,[],'2026-12-30T09:00:00.000Z');
for(const {match:m,article:a} of rows) console.log(m.kind,m.hit,m.context||'',m.similarity?.toFixed(3),a.title);
if(process.argv.includes('--export')) {
  const sample={criteria,model,rows};
  await writeFile('data/domestic-preview.json',JSON.stringify(sample,null,2)+'\n');
}
