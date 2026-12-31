// Official channel IDs, not individual broadcasts. A station can change its video ID at any time.
export const stations = [
  {key:'mbc', name:'MBC 뉴스', id:'UCF4Wxdo3inmxP-Y59wXDsFw'},
  {key:'sbs', name:'SBS 뉴스', id:'UCkinYTS9IHqOEwR1Sze2JTw'},
  {key:'jtbc', name:'JTBC 뉴스', id:'UCsU-I-vHLiaMfV_ceaYz5rQ'},
  {key:'channel-a', name:'채널A 뉴스', id:'UCfq4V1DAuaojnr2ryvWNysw'},
  {key:'kbs', name:'KBS 뉴스', id:'UCcQTRi69dsVYHN3exePtZ1A'},
  {key:'ytn', name:'YTN', id:'UChlgI3UHCOnwUGzWzbJ3H5w'},
  {key:'yonhap', name:'연합뉴스TV', id:'UCTHCOPwqNfZ0uiKOvFyhGwg'},
  {key:'mbn', name:'MBN 뉴스', id:'UCG9aFJTZ-lMCHAiO1KJsirg'},
  {key:'chosun', name:'TV조선 뉴스', id:'UCWlV3Lz_55UaX4JsMj-z__Q'},
] as const;
export type Station = typeof stations[number];
export const maxStations = 6;
export const defaultStations = stations.slice(0,4);

export function restoreStations(stored:unknown): Station[] {
  if (!Array.isArray(stored)) return defaultStations;
  const selection = Array.from(new Set(stored))
    .map(key=>stations.find(s=>s.key===key))
    .filter((s):s is Station=>!!s)
    .slice(0,maxStations);
  return selection.length ? selection : defaultStations;
}

// YouTube's broadcast playlist may include replays. Never infer live status from a title.
export function broadcastEmbed(station:Station, origin:string) {
  const url = new URL('https://www.youtube.com/embed/videoseries');
  url.search = new URLSearchParams({
    list:'UULV'+station.id.slice(2), enablejsapi:'1', origin, autoplay:'0',
    controls:'1', playsinline:'1', hl:'ko',
  }).toString();
  return url.href;
}
