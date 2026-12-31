import {broadcastPlaylist, stations, type BroadcastInfo, type BroadcastSnapshot} from './news-broadcasts';

type Item={
  id?:string;
  contentDetails?:{videoId?:string};
  snippet?:{channelId?:string;liveBroadcastContent?:string};
  liveStreamingDetails?:{actualEndTime?:string};
};

// Server-only fixed list. Neither arbitrary IDs nor the API key cross the browser boundary.
export async function readBroadcasts(apiKey:string,request:typeof fetch=fetch):Promise<BroadcastSnapshot> {
  async function list(method:'playlistItems'|'videos',query:Record<string,string>):Promise<Item[]> {
    const url=new URL('https://www.googleapis.com/youtube/v3/'+method);
    url.search=new URLSearchParams(query).toString();
    try {
      const response=await request(url,{
        headers:{'X-Goog-Api-Key':apiKey},signal:AbortSignal.timeout(4000),cache:'no-store',redirect:'error',
      });
      if (response.ok) {
        const data=await response.json();
        if (Array.isArray(data?.items)) return data.items;
      }
    } catch { /* A channel without official metadata stays unverified. */ }
    return [];
  }
  const checkedAt=Date.now();
  if (!apiKey) return {checkedAt,items:[]};
  const expected=new Map<string,string>();
  // At most 48 videos for 12 channels, within one videos.list request.
  await Promise.all(stations.map(async station=>{
    const items=await list('playlistItems',{
      part:'contentDetails',fields:'items(contentDetails/videoId)',maxResults:'4',playlistId:broadcastPlaylist(station),
    });
    for (const item of items.slice(0,4)) {
      const id=item?.contentDetails?.videoId;
      if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) expected.set(id,station.id);
    }
  }));
  const items:BroadcastInfo[]=[];
  if (!expected.size) return {checkedAt,items};
  const videos=await list('videos',{
    part:'snippet,liveStreamingDetails',id:[...expected.keys()].join(','),
    fields:'items(id,snippet(channelId,liveBroadcastContent),liveStreamingDetails/actualEndTime)',
  });
  for (const video of videos) {
    const id=video?.id,channel=video?.snippet?.channelId;
    if (!id || !channel || expected.get(id)!==channel) continue;
    const state=video.snippet?.liveBroadcastContent;
    const ended=video.liveStreamingDetails?.actualEndTime;
    const kind=ended ? '다시보기' : state==='live' ? '생방송' : state==='upcoming' ? '방송 예정' : undefined;
    if (kind) items.push({channel,video:id,kind});
  }
  return {checkedAt,items};
}
