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
  {key:'kbs-dj', name:'KBS대전', id:'UCGNza5Bq2fQFYquMgd9CeHg'},
  {key:'mbc-dj', name:'대전MBC', id:'UCQ-PQXcbNWKM0TDqBPMdC5g'},
  {key:'tjb', name:'TJB 뉴스', id:'UCfyY-4xoQHDlRvCIXPhlubQ'},
] as const;
export type Station = typeof stations[number];
export const maxStations = 6;
export const defaultStations = stations.slice(0,4);
export const chungnamStations = restoreStations(['kbs-dj','mbc-dj','tjb','ytn','yonhap']);

export function restoreStations(stored:unknown): Station[] {
  if (!Array.isArray(stored)) return defaultStations;
  const selection = Array.from(new Set(stored))
    .map(key=>stations.find(s=>s.key===key))
    .filter((s):s is Station=>!!s)
    .slice(0,maxStations);
  return selection.length ? selection : defaultStations;
}

export const broadcastPlaylist=(station:Station)=>'UULV'+station.id.slice(2);

// YouTube's broadcast playlist may include replays. Never infer live status from a title.
export function broadcastEmbed(station:Station, origin:string) {
  const url = new URL('https://www.youtube.com/embed/videoseries');
  url.search = new URLSearchParams({
    list:broadcastPlaylist(station), enablejsapi:'1', origin, autoplay:'0',
    controls:'1', playsinline:'1', hl:'ko',
  }).toString();
  return url.href;
}

export type BroadcastInfo={channel:string;video:string;kind:'생방송'|'방송 예정'|'다시보기'};
export type BroadcastSnapshot={checkedAt:number;items:BroadcastInfo[]};
export const broadcastRefreshSeconds=300;

// Only label the exact video in the player, not another live stream from the same broadcaster.
export function broadcastKind(station:Station,url:string,snapshot?:BroadcastSnapshot,now=Date.now()) {
  if (!snapshot || now<snapshot.checkedAt || now-snapshot.checkedAt>broadcastRefreshSeconds*1000) return;
  try {
    const video=new URL(url).searchParams.get('v');
    return snapshot.items.find(i=>i.channel===station.id && i.video===video)?.kind;
  } catch {return;}
}

// Give the native playlist time to advance. Two reconnects per tile, never automatic playback.
export function recoveryDelay(reason:'ended'|'buffering'|'timeout',retries:number) {
  if (retries>=2) return null;
  return (reason==='buffering' ? 25000 : 5000) * (retries+1);
}
