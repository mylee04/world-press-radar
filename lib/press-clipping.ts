import type { ClipPage } from './press-ebook';

export const clippingLimits={
  bytes:20_000_000,pages:100,pixels:20_000_000,side:3000,files:12,totalBytes:100_000_000,
  projectBytes:6_000_000,clips:30,projectPixels:30_000_000,
};
export type Size={width:number;height:number};
export type Rectangle=Size & {x:number;y:number};
export type ClipLabel={source:string;date:string;id:string;page:string};

function checkImage(kind:'image/png'|'image/jpeg',width:number,height:number){
  if(!width||!height||width>10000||height>10000||width*height>clippingLimits.pixels)
    throw Error('이미지는 한 변 10,000px, 전체 2,000만 화소까지 열 수 있습니다.');
  return {kind,width,height};
}

// Only accept PDF bytes or a bounded raster image. Do not trust extensions or File.type.
function inspectFile(data:Uint8Array){
  if(data.length>clippingLimits.bytes) throw Error('파일은 20MB까지 열 수 있습니다.');
  const view=new DataView(data.buffer,data.byteOffset,data.byteLength);
  if(data.length>5 && view.getUint32(0)===0x25504446 && data[4]===45) return {kind:'pdf' as const};
  if(data.length>=24 && view.getUint32(0)===0x89504e47 && view.getUint32(4)===0x0d0a1a0a &&
     view.getUint32(8)===13 && view.getUint32(12)===0x49484452){
    return checkImage('image/png',view.getUint32(16),view.getUint32(20));
  }
  if(data.length>4 && view.getUint16(0)===0xffd8){
    let offset=2;
    while(offset+4<=data.length && data[offset]===255){
      while(data[offset]===255) offset++;
      const marker=data[offset++];
      if(offset+2>data.length || marker===0xda || marker===0xd9)break;
      const length=view.getUint16(offset);
      if(length<2 || offset+length>data.length)break;
      if([0xc0,0xc1,0xc2].includes(marker) && length>=8){
        return checkImage('image/jpeg',view.getUint16(offset+5),view.getUint16(offset+3));
      }
      offset+=length;
    }
  }
  throw Error('PDF, PNG 또는 JPEG 파일을 선택하세요.');
}

export function clippingKind(data:Uint8Array){
  return inspectFile(data).kind;
}

export function checkSourceFiles(files:{size:number}[]){
  if(files.length>clippingLimits.files||files.reduce((total,file)=>total+file.size,0)>clippingLimits.totalBytes)
    throw Error('지면 원본은 최대 12개, 합계 100MB까지 선택하세요.');
  if(files.some(file=>file.size<=0||file.size>clippingLimits.bytes))
    throw Error('빈 파일은 열 수 없습니다. 파일당 최대 20MB입니다.');
}

export function searchKey(text:string){
  return text.normalize('NFKC').replace(/\s+/gu,'').toLowerCase();
}

export function rasterScale({width,height}:Size,pdf:boolean){
  const scale=Math.min(pdf?3:1,clippingLimits.side/Math.max(width,height));
  if(!Number.isFinite(scale)||Math.min(width,height)*scale<12)throw Error('지면 크기를 확인하세요.');
  return scale;
}
type Point={x:number;y:number};
export function region(start:Point,end:Point,size:Size):Rectangle{
  const x=(v:number)=>Math.round(Math.max(0,Math.min(v,size.width)));
  const y=(v:number)=>Math.round(Math.max(0,Math.min(v,size.height)));
  return {x:Math.min(x(start.x),x(end.x)),y:Math.min(y(start.y),y(end.y)),
    width:Math.abs(x(end.x)-x(start.x)),height:Math.abs(y(end.y)-y(start.y))};
}

export function checkCrop(area:Rectangle,size:Size){
  if(!Object.values(area).every(Number.isInteger)||area.x<0||area.y<0||area.width<12||area.height<12||
    area.x+area.width>size.width||area.y+area.height>size.height)throw Error('지면 안에서 가로·세로 12px 이상을 선택하세요.');
}

function field(value:string,max:number){
  const s=value.normalize('NFKC').trim().replace(/ +/g,' ');
  if(!s||s.length>max||/^[=+@-]|[\p{Cc}\p{Cf}\p{Cs}\uFFFD\u2028\u2029]/u.test(s))
    throw Error('매체명, 기사ID와 지면 번호를 확인하세요.');
  return s;
}

function publication({source,date,page}:Pick<ClipLabel,'source'|'date'|'page'>){
  const when=Date.parse(date+'T00:00:00Z');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date.startsWith('0000')||!Number.isFinite(when)||new Date(when).toISOString().slice(0,10)!==date)
    throw Error('올바른 발행일을 입력하세요.');
  return {source:field(source,150),date,page:field(page,24)};
}

export function clipLabel(input:ClipLabel,area:Rectangle,size:Size):ClipLabel{
  checkCrop(area,size);
  const id=field(input.id,300);
  if(/^(?:[a-z][a-z\d+.-]*:|\/\/)/iu.test(id))throw Error('기사ID는 주소가 아닌 개별 기사 코드로 입력하세요.');
  return {...publication(input),id};
}

export type ClipDetails=Omit<ClipPage,'image'>;

export function clipDetails(input:ClipDetails):ClipDetails{
  const title=input.title.trim();
  const summary=input.summary.replace(/\r\n?/g,'\n').trim();
  if(!title||title.length>300||summary.length>600||
    /[\p{Cc}\p{Cf}\p{Cs}\uFFFD\u2028\u2029]/u.test(title+summary.replaceAll('\n','')))
    throw Error('기사 제목은 1~300자, 요약은 최대 600자로 입력하세요. 특수 제어 문자는 사용할 수 없습니다.');
  return {...publication(input),title,summary};
}

// Do not pass URLs, vector images or unbounded raster dimensions to the viewer or PDF generator.
export function decodeClipImage(image:string){
  if(typeof image!=='string'||image.length>clippingLimits.projectBytes||
     !/^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(image))
    throw Error('스크랩에 포함된 이미지 형식을 확인하세요.');
  const encoded=image.slice(image.indexOf(',')+1);
  let binary:string;
  try{
    binary=atob(encoded);
    if(btoa(binary)!==encoded)throw Error();
  }catch{throw Error('이미지 인코딩을 확인하세요.');}
  const data=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)data[i]=binary.charCodeAt(i);
  const info=inspectFile(data);
  if(info.kind==='pdf'||!image.startsWith('data:'+info.kind+';'))
    throw Error('이미지 형식이 파일 내용과 다릅니다.');
  if(Math.max(info.width,info.height)>clippingLimits.side||Math.min(info.width,info.height)<12)
    throw Error('스크랩 이미지 한 변은 12~3,000px까지 허용됩니다.');
  if(info.kind==='image/png'){
    const view=new DataView(data.buffer);
    let offset=8,hasData=false,ended=false;
    while(offset+12<=data.length){
      const size=view.getUint32(offset);
      const type=view.getUint32(offset+4);
      if(type===0x6163544c)throw Error('움직이는 PNG는 사용할 수 없습니다.');
      offset+=size+12;
      if(type===0x49444154&&size>0)hasData=true;
      if(type===0x49454e44){ended=size===0&&offset===data.length;break;}
    }
    if(!hasData||!ended)throw Error('PNG 이미지가 손상되었습니다.');
  }else if(data.at(-2)!==255||data.at(-1)!==217){
    throw Error('JPEG 이미지가 손상되었습니다.');
  }
  return {...info,data};
}

const clipKeys=['title','source','date','page','summary','image'] as const;

function checkProjectBytes(value:string){
  const bytes=new TextEncoder().encode(value).length;
  if(bytes>clippingLimits.projectBytes)
    throw Error('편집본이 6MB를 넘습니다. 이미지 크기를 줄이거나 편집본을 나눠 주세요.');
  return bytes;
}

// Only the selected crops and their publication metadata travel in the portable project.
export function makeClipProject(input:ClipPage[]){
  if(!Array.isArray(input)||input.length<1||input.length>clippingLimits.clips)
    throw Error('편집본은 기사 1~30건으로 구성하세요.');
  let pixels=0,imageBytes=0;
  const images:ReturnType<typeof decodeClipImage>[]=[];
  const clips=input.map(item=>{
    if(!item||typeof item!=='object'||Object.keys(item).length!==clipKeys.length||
       !clipKeys.every(key=>Object.hasOwn(item,key)&&typeof item[key]==='string'))
      throw Error('스크랩의 제목, 매체명, 발행일, 지면 번호, 요약 및 이미지 항목을 확인하세요.');
    imageBytes+=item.image.length;
    if(imageBytes>clippingLimits.projectBytes)throw Error('편집본은 6MB까지 가능합니다. 이미지 크기를 줄여 주세요.');
    const image=decodeClipImage(item.image);
    images.push(image);
    const {width,height}=image;
    pixels+=width*height;
    if(pixels>clippingLimits.projectPixels)
      throw Error('편집본은 합계 3,000만 화소까지 가능합니다. 이미지 크기를 줄이거나 편집본을 나눠 주세요.');
    return {...clipDetails(item),image:item.image};
  });
  const json=JSON.stringify({version:1,clips});
  const bytes=checkProjectBytes(json);
  return {clips,json,bytes,pixels,images};
}

export function parseClipProject(json:string):ClipPage[]{
  checkProjectBytes(json);
  let project;
  try{project=JSON.parse(json);}catch{throw Error('편집본 JSON 파일을 읽을 수 없습니다.');}
  if(!project||project.version!==1||Object.keys(project).length!==2||!Array.isArray(project.clips))
    throw Error('지면 스크랩 편집본 버전 1을 선택하세요.');
  return makeClipProject(project.clips).clips;
}
