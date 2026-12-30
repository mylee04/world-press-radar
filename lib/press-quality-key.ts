import { canonicalArticleUrl } from './foreign-stories';

// Only verified publishers with identical numeric story IDs, paths and timestamps.
const oldFeeds=/^http:\/\/www\.(?:enewstoday|ccnnews|chungnamilbo)\.co\.kr\/news\/articleView\.html\?idxno=\d+$/;
const httpLedgers=/^https?:\/\/www\.(?:daejeontoday\.com|smaeil\.com|seoulilbo\.com|jeonmae\.co\.kr)\/news\/articleView\.html\?idxno=\d+$/;

export function qualityUrl(url:string){
  const key=canonicalArticleUrl(url);
  return oldFeeds.test(key)||httpLedgers.test(key) ? key.replace(/^http:/,'https:') : key;
}

// Hash input only. Preserve existing first-observation IDs for feeds that used HTTP.
// Links shown to reviewers and exported to reference files still use HTTPS.
export function evidenceIdentity(url:string){
  const key=qualityUrl(url);
  return httpLedgers.test(key) ? key.replace(/^https:/,'http:') : key;
}
