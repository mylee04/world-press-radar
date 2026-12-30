import { makeClipProject, type decodeClipImage } from './press-clipping';
import type { ClipPage } from './press-ebook';

// All captions are document text. Only validated image bytes are embedded,
// with locally generated paths and IDs rather than external references.
export type Paragraph = { style: 'body'|'title'|'lead'|'notice'|'note'|'urgent'; text: string };
const encoder = new TextEncoder();
export const hwpxType = 'application/hwp+zip';

function crc32(bytes: Uint8Array) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

// HWPX requires mimetype as the first, uncompressed entry. All names are
// constant ASCII and all parts use ZIP's STORE method for offline exports.
function storeZip(files: Record<string, string | Uint8Array>) {
  const entries = Object.entries(files).map(([name, text]) => ({
    name: encoder.encode(name), bytes: typeof text === 'string' ? encoder.encode(text) : text,
  }));
  const directory = entries.reduce((size, file) => size + 30 + file.name.length + file.bytes.length, 0);
  const directorySize = entries.reduce((size, file) => size + 46 + file.name.length, 0);
  if (directory + directorySize >= 0xffffffff) throw Error('문서 용량이 너무 큽니다.');
  const out = new Uint8Array(directory + directorySize + 22);
  const view = new DataView(out.buffer);
  const u16 = (at: number, value: number) => view.setUint16(at, value, true);
  const u32 = (at: number, value: number) => view.setUint32(at, value, true);
  let start = 0, record = directory;
  for (const {name, bytes} of entries) {
    u32(start, 0x04034b50);
    u16(start + 4, 20);
    u16(start + 12, 0x21); // ZIP minimum date, 1980-01-01.
    u32(start + 14, crc32(bytes));
    u32(start + 18, bytes.length);
    u32(start + 22, bytes.length);
    u16(start + 26, name.length);
    out.set(name, start + 30);
    out.set(bytes, start + 30 + name.length);
    u32(record, 0x02014b50);
    u16(record + 4, 20);
    out.set(out.subarray(start + 4, start + 30), record + 6);
    u32(record + 42, start);
    out.set(name, record + 46);
    start += 30 + name.length + bytes.length;
    record += 46 + name.length;
  }
  u32(record, 0x06054b50);
  u16(record + 8, entries.length);
  u16(record + 10, entries.length);
  u32(record + 12, directorySize);
  u32(record + 16, directory);
  return out;
}

function clean(text: string) {
  return text.replace(/[\u0000-\u001f\ud800-\udfff\ufffe\uffff]/gu, ' ');
}
function xml(text: string) {
  return clean(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
const decl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const schema = 'http://www.hancom.co.kr/hwpml/2011/';
const languages = ['hangul','latin','hanja','japanese','other','symbol','user'];
// Height in hundredths of a point, text color, bold and paragraph spacing.
const properties = {
  body: [1100,'#183443',false,0], title: [1900,'#133749',true,400],
  lead: [1150,'#006960',true,950], notice: [1000,'#006960',true,200],
  note: [900,'#506675',false,0], urgent: [1150,'#923515',true,950],
} as const;
const formats = Object.values(properties);
function header(pictures: boolean) {
  const refs = (value: number) => languages.map(lang => lang+'="'+value+'"').join(' ');
  const fonts = languages.map(lang =>
    `<hh:fontface lang="${lang.toUpperCase()}" fontCnt="1"><hh:font id="0" face="함초롬돋움" type="TTF" isEmbedded="0"/></hh:fontface>`).join('');
  const chars = formats.map(([height, color, bold], id) =>
    `<hh:charPr id="${id}" height="${height}" textColor="${color}" shadeColor="none" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="1">
      <hh:fontRef ${refs(0)}/><hh:ratio ${refs(100)}/><hh:spacing ${refs(0)}/><hh:relSz ${refs(100)}/><hh:offset ${refs(0)}/>
      ${bold ? '<hh:bold/>' : ''}<hh:underline type="NONE" shape="SOLID" color="#000000"/><hh:strikeout shape="NONE" color="#000000"/>
      <hh:outline type="NONE"/><hh:shadow type="NONE" color="#000000" offsetX="0" offsetY="0"/>
    </hh:charPr>`).join('');
  const paragraphFormats = pictures ? [...formats, properties.body] : formats;
  const paragraphs = paragraphFormats.map(([, , bold, space], id) =>
    `<hh:paraPr id="${id}" tabPrIDRef="0" condense="0" fontLineHeight="0" snapToGrid="0" suppressLineNumbers="0" checked="0" textDir="LTR">
      <hh:align horizontal="${id === formats.length ? 'CENTER' : 'LEFT'}" vertical="BASELINE"/><hh:heading type="NONE" idRef="0" level="0"/>
      <hh:breakSetting breakLatinWord="BREAK_WORD" breakNonLatinWord="BREAK_WORD" widowOrphan="1" keepWithNext="${Number(bold)}" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/>
      <hh:autoSpacing eAsianEng="0" eAsianNum="0"/>
      <hh:margin><hc:intent value="0" unit="HWPUNIT"/><hc:left value="0" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/>
        <hc:prev value="${space}" unit="HWPUNIT"/><hc:next value="140" unit="HWPUNIT"/></hh:margin>
      <hh:lineSpacing type="PERCENT" value="${id === formats.length ? 100 : 155}" unit="HWPUNIT"/>
      <hh:border borderFillIDRef="1" offsetLeft="0" offsetRight="0" offsetTop="0" offsetBottom="0" connect="0" ignoreMargin="0"/>
    </hh:paraPr>`).join('');
  return decl + `<hh:head xmlns:hh="${schema}head" xmlns:hc="${schema}core" version="1.5" secCnt="1">
    <hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/>
    <hh:refList><hh:fontfaces itemCnt="7">${fonts}</hh:fontfaces>
      <hh:borderFills itemCnt="1"><hh:borderFill id="1" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0">
        <hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>
        ${['leftBorder','rightBorder','topBorder','bottomBorder','diagonal'].map(side => `<hh:${side} type="NONE" width="0.1 mm" color="#000000"/>`).join('')}
      </hh:borderFill></hh:borderFills>
      <hh:charProperties itemCnt="${formats.length}">${chars}</hh:charProperties>
      <hh:tabProperties itemCnt="1"><hh:tabPr id="0" autoTabLeft="0" autoTabRight="0"/></hh:tabProperties>
      <hh:paraProperties itemCnt="${paragraphFormats.length}">${paragraphs}</hh:paraProperties>
      <hh:styles itemCnt="1"><hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/></hh:styles>
    </hh:refList>
    <hh:compatibleDocument targetProgram="HWP201X"><hh:layoutCompatibility/></hh:compatibleDocument>
    <hh:docOption><hh:linkinfo path="" pageInherit="0" footnoteInherit="0"/></hh:docOption>
  </hh:head>`;
}
const page = `<hp:run charPrIDRef="0"><hp:secPr id="0" textDirection="HORIZONTAL" spaceColumns="1134" tabStop="8000"
    tabStopVal="4000" tabStopUnit="HWPUNIT" outlineShapeIDRef="0" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="0">
  <hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/><hp:startNum pageStartsOn="BOTH" page="0" pic="0" tbl="0" equation="0"/>
  <hp:visibility hideFirstHeader="0" hideFirstFooter="0" hideFirstMasterPage="0" border="SHOW_ALL" fill="SHOW_ALL" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="0"/>
  <hp:pagePr landscape="WIDELY" width="59528" height="84186" gutterType="LEFT_ONLY">
    <hp:margin header="2835" footer="2835" gutter="0" left="5669" right="5669" top="3402" bottom="3402"/>
  </hp:pagePr>
  <hp:pageBorderFill type="BOTH" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER">
    <hp:offset left="1417" right="1417" top="1417" bottom="1417"/>
  </hp:pageBorderFill>
</hp:secPr><hp:ctrl><hp:colPr id="0" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl></hp:run>`;

function picture(image: ReturnType<typeof decodeClipImage>, n: number, caption: string) {
  // HWPUNIT = 1/7200 inch, with 96 px per inch. Preserve the native crop and
  // scale the drawing to leave room for its heading on this A4 page.
  const w = image.width * 75, h = image.height * 75;
  const scale = Math.min(1, 48000 / w, 55000 / h);
  const width = Math.round(w * scale), height = Math.round(h * scale);
  const matrix = (name: string, factor = 1) =>
    `<hc:${name} e1="${factor}" e2="0" e3="0" e4="0" e5="${factor}" e6="0"/>`;
  const margin = 'left="0" right="0" top="0" bottom="0"';
  return `<hp:pic id="${100000 + n}" zOrder="${n-1}" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM"
    textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" href="" groupLevel="0" instid="${200000+n}" reverse="0">
    <hp:offset x="0" y="0"/><hp:orgSz width="${w}" height="${h}"/><hp:curSz width="${width}" height="${height}"/>
    <hp:flip horizontal="0" vertical="0"/><hp:rotationInfo angle="0" centerX="${width>>1}" centerY="${height>>1}" rotateimage="0"/>
    <hp:renderingInfo>${matrix('transMatrix')}${matrix('scaMatrix',scale)}${matrix('rotMatrix')}</hp:renderingInfo>
    <hc:img binaryItemIDRef="image${n}" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/>
    <hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="${w}" y="0"/><hc:pt2 x="${w}" y="${h}"/><hc:pt3 x="0" y="${h}"/></hp:imgRect>
    <hp:imgClip left="0" right="${w}" top="0" bottom="${h}"/><hp:inMargin ${margin}/>
    <hp:imgDim dimwidth="${w}" dimheight="${h}"/><hp:effects/>
    <hp:sz width="${width}" widthRelTo="ABSOLUTE" height="${height}" heightRelTo="ABSOLUTE" protect="0"/>
    <hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0"
      vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="CENTER" vertOffset="0" horzOffset="0"/>
    <hp:outMargin ${margin}/><hp:shapeComment>${xml(caption)}</hp:shapeComment>
  </hp:pic><hp:t/>`;
}

export function writeHwpx(title: string, lines: Paragraph[], clips: ClipPage[] = []) {
  if (!lines.length && !clips.length) throw Error('빈 보고서는 저장할 수 없습니다.');
  const document: (Paragraph & { graphic?: string; newPage?: boolean })[] = [...lines];
  const binaries: Record<string, Uint8Array> = {};
  let manifest = '';
  if (clips.length) {
    const project = makeClipProject(clips);
    project.clips.forEach((clip, index) => {
      const image = project.images[index];
      const n = index + 1;
      const path = 'BinData/image' + n + (image.kind === 'image/png' ? '.png' : '.jpg');
      binaries[path] = image.data;
      manifest += `<opf:item id="image${n}" href="${path}" media-type="${image.kind}" isEmbeded="1"/>`;
      document.push(
        {style:'notice', text:[clip.source,clip.date,clip.page].join(' · '), newPage:document.length > 0},
        {style:'lead', text:clip.title},
        {style:'body', text:'', graphic:picture(image,n,clip.title)},
      );
      if (clip.summary) {
        for (const text of clip.summary.split('\n')) document.push({style:'body',text});
      }
    });
  }
  const section = document.map(({style, text, graphic, newPage}, i) => {
    const id = formats.indexOf(properties[style]);
    return `<hp:p id="${i}" paraPrIDRef="${graphic ? formats.length : id}" styleIDRef="0" pageBreak="${newPage ? 1 : 0}" columnBreak="0" merged="0">${i ? '' : page}` +
      `<hp:run charPrIDRef="${id}">${graphic ?? '<hp:t>' + xml(text) + '</hp:t>'}</hp:run></hp:p>`;
  }).join('');
  const core = clips.length ? ` xmlns:hc="${schema}core"` : '';
  return storeZip({
    'mimetype': hwpxType,
    'version.xml': decl + `<hv:HCFVersion xmlns:hv="${schema}version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="1" buildNumber="0" os="1" xmlVersion="1.5" application="World Press Radar" appVersion="1.0"/>`,
    'Contents/header.xml': header(clips.length > 0),
    'Contents/section0.xml': decl + `<hs:sec xmlns:hs="${schema}section" xmlns:hp="${schema}paragraph"${core}>${section}</hs:sec>`,
    'Preview/PrvText.txt': document.map(line => clean(line.text)).join('\r\n').slice(0, 2048),
    'settings.xml': decl + `<ha:HWPApplicationSetting xmlns:ha="${schema}app"><ha:CaretPosition listIDRef="0" paraIDRef="0" pos="0"/></ha:HWPApplicationSetting>`,
    'Contents/content.hpf': decl + `<opf:package xmlns:opf="http://www.idpf.org/2007/opf/" version="" unique-identifier="" id="">
      <opf:metadata><opf:title>${xml(title)}</opf:title><opf:language>ko</opf:language><opf:meta name="creator" content="text">World Press Radar</opf:meta></opf:metadata>
      <opf:manifest><opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>
        <opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/>
        <opf:item id="settings" href="settings.xml" media-type="application/xml"/>${manifest}</opf:manifest>
      <opf:spine><opf:itemref idref="header" linear="yes"/><opf:itemref idref="section0" linear="yes"/></opf:spine>
    </opf:package>`,
    'META-INF/container.xml': decl + `<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container">
      <ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/>
      <ocf:rootfile full-path="Preview/PrvText.txt" media-type="text/plain"/></ocf:rootfiles></ocf:container>`,
    'META-INF/manifest.xml': decl + '<odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>',
    ...binaries,
  });
}
