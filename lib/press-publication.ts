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

// Chromium stamps the first PDF object with the current second. Use the approval
// time for this edition so a confirmed retry can reproduce the exact same bytes.
// Only replace Skia's fixed-width UTC date fields, leaving cross-references intact.
function stampEdition(data:Uint8Array,approvedAt:number){
  const bytes=Buffer.from(data.buffer,data.byteOffset,data.byteLength);
  const header=bytes.subarray(0,8192).toString('latin1').split('\nendobj',1)[0];
  const dates=/\n\/Producer \(Skia\/PDF [^\n]*\)\n\/CreationDate \(D:(\d{14})\+00'00'\)\n\/ModDate \(D:(\d{14})\+00'00'\)>>$/.exec(header);
  if(!dates)return;
  const timestamp=new Date(approvedAt).toISOString().slice(0,19).replace(/\D/g,'');
  if(timestamp.length!==14)return;
  for(const field of ['/CreationDate (D:', '/ModDate (D:']){
    bytes.write(timestamp,header.lastIndexOf(field)+field.length,14,'ascii');
  }
}

export async function generateFiles(report:BookReport,clips:ClipPage[],formats:FileFormat[],revision=0,approvedAt?:number){
  const files:GeneratedFile[]=[];
  const basename=report.filename.replace(/\.hwpx$/,'')+(revision?'-수정'+revision:'');
  for(const format of formats){
    if(format==='pdf'){
      const data=await pressPdf(report,clips);
      if(approvedAt)stampEdition(data,approvedAt);
      files.push({format,name:basename+'.pdf',media:'application/pdf',data});
    }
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
    if(!target || target.id!==job.target || (b.plates&&!target.formats) ||
      b.status!=='sending' || b.approvedAt!==job.payload.approvedAt || b.target?.id!==job.target)return failure();
    const revision=b.corrections?.length??0;
    const priorFiles=b.deliveries?.find(d=>d.revision===revision && d.approvedAt===b.approvedAt && d.files)?.files;
    let files:GeneratedFile[]=[];
    if(target.formats){
      const {report,clips}=publication(w,b,directory);
      files=await generateFiles(report,clips,target.formats,revision,b.approvedAt);
    }
    // The profile may have expired or been deleted while Chrome was printing.
    if(!stillCurrent())return failure();
    return await deliverBriefWithReceipt(w.id,tokenHash,job.target,job.id,job.payload,files,priorFiles);
  }catch{return failure();}
}
