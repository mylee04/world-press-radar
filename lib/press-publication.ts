import { domesticHwpx, domesticReport } from './domestic-report';
import { hwpxType } from './domestic-report-hwpx';
import { briefEntries, type Brief, type BriefWatch, type FileFormat, type prepareDelivery } from './press-briefing';
import { deliverBriefWithReceipt, deliveryTarget, type GeneratedFile, type Receipt } from './press-delivery';
import { ebookHtml, type BookReport, type ClipPage } from './press-ebook';
import { pressPdf } from './press-pdf';
import { readPlates } from './press-plates';

export function publication(w:BriefWatch,b:Brief,directory:string){
  if(!b.approvedAt||b.status==='draft')throw Error('승인본을 먼저 확인하세요.');
  const clips=readPlates(directory,b.plates);
  const revision=b.corrections?.length;
  const label=w.criteria.name+(revision?' · 수정 '+revision+'차':'');
  const entries=briefEntries(b);
  const report=domesticReport({entries,clips,scheduled:b.issue,approvedTime:b.approvedAt,
    daily:b.issue.daily,overview:b.overview,partial:b.partial,demo:false,label});
  if(!report || report.items.length!==entries.length)throw Error('보고서 승인 범위를 확인하세요.');
  for(const item of report.items)item.signoff=report.created;
  return {report,clips};
}

export async function generateFiles(report:BookReport,clips:ClipPage[],formats:FileFormat[],revision=0){
  const files:GeneratedFile[]=[];
  const basename=report.filename.replace(/\.hwpx$/,'')+(revision?'-수정'+revision:'');
  for(const format of formats){
    if(format==='pdf')files.push({format,name:basename+'.pdf',media:'application/pdf',data:await pressPdf(report,clips)});
    else if(format==='hwpx')files.push({format,name:basename+'.hwpx',media:hwpxType,data:domesticHwpx(report,clips)});
    else if(format==='ebook')files.push({format,name:basename+'.html',media:'text/html;charset=utf-8',
      data:new TextEncoder().encode(await ebookHtml(report,clips))});
    else throw Error('지원하지 않는 파일 형식입니다.');
  }
  return files;
}

type Job=NonNullable<ReturnType<typeof prepareDelivery>>;
export async function dispatchBrief(w:BriefWatch,b:Brief,directory:string,tokenHash:string,job:Job,
  stillCurrent:()=>boolean):Promise<Receipt>{
  const failure=()=>({ok:false,at:Date.now()});
  try {
    const target=deliveryTarget(w.id,tokenHash);
    if(!target || target.id!==job.target || (b.plates&&!target.formats))return failure();
    let files:GeneratedFile[]=[];
    if(target.formats){
      const {report,clips}=publication(w,b,directory);
      files=await generateFiles(report,clips,target.formats,b.corrections?.length);
      // The profile may have expired or been deleted while Chrome was printing.
      if(!stillCurrent())return failure();
    }
    return await deliverBriefWithReceipt(w.id,tokenHash,job.target,job.id,job.payload,files);
  }catch{return failure();}
}
