export interface ArticleLanguageHint {
  /** ISO 639-1 or 'und' if there is not enough evidence or the signals conflict. */
  code: string;
  declared: string;
  detected: string;
  conflict: boolean;
}

const aliases = new Map<string, string>();
for (const [code, labels] of Object.entries({
  ko: 'kor korean 한국어', ja: 'jpn japanese 日本語', zh: 'chi zho cmn chinese 中文',
  th: 'tha thai', vi: 'vie vietnamese', en: 'eng english', de: 'deu ger german deutsch',
  es: 'spa spanish español', fr: 'fra fre french français', ms: 'msa may zlm malay',
  id: 'ind indonesian in', ru: 'rus russian', pt: 'por portuguese', it: 'ita italian', ar: 'ara arabic',
})) {
  for (const label of labels.split(' ')) aliases.set(label, code);
}

// Keep other valid codes from the global catalog. Never guess from a country or a publisher.
const languageNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });

function normalizeDeclaration(language?: string | null): string {
  const primary = language?.trim().toLowerCase().split(/[-_]/, 1)[0];
  if (!primary) return 'und';
  return aliases.get(primary) ?? (/^[a-z]{2}$/.test(primary) && languageNames.of(primary) ? primary : 'und');
}

// Strong cues score twice. Shared words can support a decision, but cannot
// distinguish neighbours (especially Indonesian and Malay) on their own.
const cues = new Map<string, [string, number][]>();
function addWords(code: string, strong: string, supporting: string) {
  for (const [words, weight] of [[strong, 2], [supporting, 1]] as const) {
    for (const word of words.split(/\s+/)) {
      const entries = cues.get(word) ?? [];
      entries.push([code, weight]);
      cues.set(word, entries);
    }
  }
}

addWords('en',
  'the with from after amid will this over more into plans says launches expands announces opens reports warns urges approves proposes adds signs ' +
  'government president minister council officials talks flights trade growth climate global summit workers night public',
  'a an of to for in as and is on by at its has are was new first south north city market policy pilot bus routes');
addWords('fr',
  'séoul corée dans avec pour cette sur aux des les une après entre selon son nouveau nouvelle ouvre lance annonce ' +
  'gouvernement président ministre hausse première transports ville économie accord sommet',
  'de du la le en à et au que un est sud ligne nuit');
addWords('es',
  'seúl corea los las por con para una sus tras desde entre según nuevo nueva anuncia abre lanza presenta ' +
  'gobierno presidente ministro aumenta ciudad transporte economía países millones primera cumbre',
  'de del el la en un al y que se es su más sur a línea prueba');
addWords('de',
  'südkorea südkoreas der die das den dem des ein eine mit für und nach auf von über zum zur bei aus wird durch ' +
  'neue neuen erweitert startet plant kündigt besucht testet nachtbusse regierung präsident stadt wirtschaft gipfel',
  'im am in zu an sich um ist hat als vor auch es mehr soll ab');
addWords('vi',
  'thành phố quốc chính phủ người dân tại giao thông công cộng tuyến khai phát triển sách hợp tác',
  'và về cho từ các của trong với nam hàn đã sẽ mở mới xe');
const sharedMalay = 'yang di ke dan untuk dari pada dengan akan ini selatan lebih menguji malam meningkatkan';
addWords('ms',
  'kerajaan perkhidmatan pengangkutan baharu awam pelancong pelaburan syarikat dilancarkan ringgit pelancongan ' +
  'bandar antarabangsa bas',
  sharedMalay);
addWords('id',
  'pemerintah kebijakan layanan wisatawan transportasi meluncurkan investasi perusahaan resmi pariwisata ' +
  'internasional listrik mengumumkan peresmian rute kota',
  sharedMalay);

function latinHint(text: string): string {
  const words = new Set(text.match(/\p{Script=Latin}+/gu));
  if (words.size < 3) return 'und';
  const scores = new Map<string, number>();
  let vietnamese = 0;
  for (const word of words) {
    if (/[ơưạ-ỹ]/u.test(word)) vietnamese++;
    for (const [code, weight] of cues.get(word) ?? []) {
      scores.set(code, (scores.get(code) ?? 0) + weight);
    }
  }
  if (vietnamese >= 2) return 'vi';

  const [first, second] = [...scores].sort((a, b) => b[1] - a[1]);
  if (!first || first[1] < 3 || first[1] - (second?.[1] ?? 0) < 2) return 'und';
  return first[0];
}

function detectText(text: string): string {
  const letters = text.match(/\p{Letter}/gu)?.length ?? 0;
  if (letters < 3) return 'und';
  const hangul = text.match(/\p{Script=Hangul}/gu)?.length ?? 0;
  const kana = text.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0;
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0;
  const thai = text.match(/\p{Script=Thai}/gu)?.length ?? 0;
  if (hangul >= 3 && hangul > letters / 2) return 'ko';
  if (thai >= 4 && thai > letters / 2) return 'th';
  if (kana && kana + han > letters / 2) return 'ja';
  // Han alone is shared with Japanese. Require a distinctive word or character
  // before assigning either traditional or simplified Chinese.
  if (han >= 4 && han > letters / 2) {
    if (text.includes('韓国')) return 'ja';
    if (/首[尔爾]|韩国|韓國|中國|中国大陆|宣布|推出|新增|[这這们們为為与與将將发發开务]/u.test(text)) return 'zh';
  }
  if ((text.match(/\p{Script=Latin}/gu)?.length ?? 0) > letters / 2) return latinHint(text);
  return 'und';
}

/** A bounded review hint from the article itself, independent of outlet metadata. */
export function inferArticleLanguage(item: {
  title: string;
  snippet?: string | null;
  language?: string | null;
}): ArticleLanguageHint {
  const declared = normalizeDeclaration(item.language);
  const text = [item.title.slice(0, 320), item.snippet?.slice(0, 1200)]
    .join(' ')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/https?:\/\/\S+|<[^<>]*>|&[\w#]+;/gu, ' ');
  const detected = detectText(text);
  const conflict = declared !== 'und' && detected !== 'und' && declared !== detected;
  return {
    code: conflict ? 'und' : detected === 'und' ? declared : detected,
    declared,
    detected,
    conflict,
  };
}
