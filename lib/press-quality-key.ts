import { canonicalArticleUrl } from './foreign-stories';

// This publisher's RSS emits HTTP while its public page advertises HTTPS.
// Only merge identical, numeric article paths. Keep other publishers untouched.
export function qualityUrl(url:string){
  const key=canonicalArticleUrl(url);
  return /^http:\/\/www\.enewstoday\.co\.kr\/news\/articleView\.html\?idxno=\d+$/.test(key)
    ?'https:'+key.slice(5):key;
}
