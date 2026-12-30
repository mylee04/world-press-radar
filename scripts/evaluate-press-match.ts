import { writeFile } from 'node:fs/promises';
import benchmark from '../data/foreign-seoul-benchmark.json';
import { parseCriteria, screeningTexts, scoreRows, screeningVersion } from '../lib/press-match';
import { embed } from '../lib/press-vectors';

const criteria=parseCriteria(benchmark.profile);
const articles=benchmark.cases.map(({title,language},index)=>({
  title, language, source:'가상 매체 '+language.toUpperCase(), url:'https://example.org/headline/'+index,
  publicationDatetime:new Date(Date.UTC(2026,11,30,0,index)).toISOString(), snippet:'',country:'',sourceCountry:'',
}));
const {model,vectors}=await embed(screeningTexts(criteria,articles,[]));
const rows=scoreRows(criteria,articles,vectors,model,[],'');
const report=rows.map(({match:m},i)=>({...benchmark.cases[i],matched:m.kind!=='exclude',direct:!!m.hit,flagged:!!m.urgent,similarity:m.similarity?.toFixed(3)}));
for(const mode of ['direct','matched'] as const){
  const hits=report.filter(row=>row[mode]);
  const tp=hits.filter(r=>r.expected).length;
  const fn=report.filter(row=>!row[mode] && row.expected).length;
  console.log({model,mode,total:rows.length,tp,fp:hits.length-tp,fn,precision:tp/hits.length,recall:tp/(tp+fn),
    urgentFound:hits.filter(row=>row.urgent).length,urgentAlerts:hits.filter(row=>row.urgent&&row.flagged).length});
}
console.log('Review errors',report.filter(row=>row.expected!==row.matched).map(row=>[row.title,row.expected,row.similarity]));
if (process.argv.includes('--export')) {
  const sample={model,rule:screeningVersion,rows:rows.map(r=>r.match)};
  await writeFile('data/foreign-seoul-predictions.json',JSON.stringify(sample,null,2)+'\n');
}
