type LanguagePair = { sourceLanguage: string; targetLanguage: string };
type OnDeviceTranslator = {
  create(pair: LanguagePair): Promise<{ translate(text: string): Promise<string>; destroy(): void }>;
  availability(pair: LanguagePair): Promise<string>;
};

export function deviceTranslator() {
  return (globalThis as typeof globalThis & { Translator?: OnDeviceTranslator }).Translator;
}

// No fallback to a remote translation service. The browser may need a language pack.
export async function translateExcerpt(lang: string, title: string, snippet: string) {
  const api = deviceTranslator();
  if (!api || ['und', 'ko'].includes(lang)) throw new Error('지원 브라우저에서 외국어를 선택하세요.');
  const pair = { sourceLanguage: lang, targetLanguage: 'ko' };
  if (await api.availability(pair) === 'unavailable') throw new Error('이 브라우저에서 지원하지 않는 언어 조합입니다.');
  const translator = await api.create(pair);
  try {
    return await translator.translate([title, snippet].filter(Boolean).join('\n'));
  } finally {
    translator.destroy();
  }
}
