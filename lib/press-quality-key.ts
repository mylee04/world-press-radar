import { canonicalArticleUrl } from './foreign-stories';

// These three RSS feeds publish the same numeric article IDs over HTTP and HTTPS.
// Only merge identical, numeric article paths. Keep other publishers untouched.
export function qualityUrl(url:string){
  const key=canonicalArticleUrl(url);
  return /^http:\/\/www\.(?:enewstoday|ccnnews|chungnamilbo)\.co\.kr\/news\/articleView\.html\?idxno=\d+$/.test(key)
    ?'https:'+key.slice(5):key;
}
