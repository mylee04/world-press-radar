export const clippingLimits={bytes:20_000_000,pages:100,pixels:20_000_000,side:3000};
export type Size={width:number;height:number};
export type Rectangle=Size & {x:number;y:number};
export type ClipLabel={source:string;date:string;id:string;page:string};

function checkImage(width:number,height:number){
  if(!width||!height||width>10000||height>10000||width*height>clippingLimits.pixels)
    throw Error('이미지는 한 변 10,000px, 전체 2,000만 화소까지 열 수 있습니다.');
}

// Only accept PDF bytes or a bounded raster image. Do not trust extensions or File.type.
export function clippingKind(data:Uint8Array){
  if(data.length>clippingLimits.bytes) throw Error('파일은 20MB까지 열 수 있습니다.');
  const view=new DataView(data.buffer,data.byteOffset,data.byteLength);
  if(data.length>5 && view.getUint32(0)===0x25504446 && data[4]===45) return 'pdf';
  if(data.length>=24 && view.getUint32(0)===0x89504e47 && view.getUint32(4)===0x0d0a1a0a &&
     view.getUint32(8)===13 && view.getUint32(12)===0x49484452){
    checkImage(view.getUint32(16),view.getUint32(20));
    return 'image/png';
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
        checkImage(view.getUint16(offset+5),view.getUint16(offset+3));
        return 'image/jpeg';
      }
      offset+=length;
    }
  }
  throw Error('PDF, PNG 또는 JPEG 파일을 선택하세요.');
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

export function clipLabel(input:ClipLabel,area:Rectangle,size:Size):ClipLabel{
  if(!Object.values(area).every(Number.isInteger)||area.x<0||area.y<0||area.width<12||area.height<12||
    area.x+area.width>size.width||area.y+area.height>size.height)throw Error('지면 안에서 가로·세로 12px 이상을 선택하세요.');
  function field(value:string,max:number){
    const s=value.normalize('NFKC').trim().replace(/ +/g,' ');
    if(!s||s.length>max||/^[=+@-]|[\p{Cc}\p{Cf}\p{Cs}\uFFFD\u2028\u2029]/u.test(s))
      throw Error('매체명, 기사ID와 지면 번호를 확인하세요.');
    return s;
  }
  const {date}=input;
  const when=Date.parse(date+'T00:00:00Z');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(when)||new Date(when).toISOString().slice(0,10)!==date)
    throw Error('올바른 발행일을 입력하세요.');
  const id=field(input.id,300);
  if(/^(?:[a-z][a-z\d+.-]*:|\/\/)/iu.test(id))throw Error('기사ID는 주소가 아닌 개별 기사 코드로 입력하세요.');
  return {source:field(input.source,150),id,date,page:field(input.page,24)};
}
