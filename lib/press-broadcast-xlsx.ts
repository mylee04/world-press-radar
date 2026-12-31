import { broadcastCsv, type Program, type VerifiedStory } from './press-broadcast';
import { storeZip } from './store-zip';

export const broadcastExcelMime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const decl='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const main='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const pkg='http://schemas.openxmlformats.org/package/2006/relationships';
const kstStamp=(at:number)=>new Date(at+9*3600000).toISOString().slice(0,23).replace('T',' ');

// All inputs are inline strings. No user-controlled formulas, links or XML attributes.
function cell(value:string){
  if(value.length>32767||/[\p{Cc}\p{Cf}\p{Cs}\uFFFE\uFFFF]/u.test(value))
    throw Error('방송 정보에 엑셀에 저장할 수 없는 문자가 있습니다.');
  return value.replace(/_(?=x[a-f\d]{4}_)/giu,'_x005F_')
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}

export function broadcastXlsx(program:Program,stories:VerifiedStory[],now:number){
  // Validate the full review ledger before filtering. Its overlap, chronology and
  // identity checks also apply to records not included in the selected list.
  broadcastCsv(program,stories,now);
  const selected=stories.filter(s=>s.selected).sort((a,b)=>a.start-b.start);
  if(!selected.length)throw Error('검수를 마치고 선정한 보도만 목록으로 저장할 수 있습니다.');
  if(program.name.length>120)throw Error('프로그램은 120자 이내로 입력하세요.');
  const rows=[
    ['기관','방송사','프로그램','고유 기사 코드','보도 시작 (KST)','보도 종료 (KST)','수집 시각 (KST)'],
    ...selected.map(s=>[program.agency,program.source,program.name,s.code,
      kstStamp(program.start+s.start),kstStamp(program.start+s.end),kstStamp(s.collected)]),
  ];
  const range='A1:G'+rows.length;
  const columns=[24,20,30,38,29,29,29].map((width,i)=>
    `<col min="${i+1}" max="${i+1}" width="${width}" customWidth="1"/>`).join('');
  const data=rows.map((row,i)=>`<row r="${i+1}" ht="${i?26:30}" customHeight="1">`+
    row.map((text,j)=>
      `<c r="${String.fromCharCode(65+j)}${i+1}" t="inlineStr" s="${i?0:1}"><is><t xml:space="preserve">${cell(text)}</t></is></c>`
    ).join('')+'</row>').join('');
  return storeZip({
    '[Content_Types].xml':decl+`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="${broadcastExcelMime}.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
      <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
    </Types>`,
    '_rels/.rels':decl+`<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml':decl+`<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="선정 방송 목록" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':decl+`<Relationships xmlns="${pkg}">
      <Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/>
      <Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/>
    </Relationships>`,
    'xl/styles.xml':decl+`<styleSheet xmlns="${main}">
      <fonts count="2"><font><sz val="11"/><name val="맑은 고딕"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="맑은 고딕"/></font></fonts>
      <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF183F6B"/><bgColor indexed="64"/></patternFill></fill></fills>
      <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
      <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
      <cellXfs count="2">
        <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>
        <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
      </cellXfs>
      <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
    </styleSheet>`,
    'xl/worksheets/sheet1.xml':decl+`<worksheet xmlns="${main}"><dimension ref="${range}"/>
      <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
      <cols>${columns}</cols><sheetData>${data}</sheetData><autoFilter ref="${range}"/>
    </worksheet>`,
  });
}
