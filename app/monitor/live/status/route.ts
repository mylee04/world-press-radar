import {unstable_cache} from 'next/cache';
import {broadcastRefreshSeconds} from '@/lib/news-broadcasts';
import {readBroadcasts} from '@/lib/news-broadcasts-status';

// One shared cache across viewers. Requests cannot choose stations or force refreshes.
const snapshot=unstable_cache(
  ()=>readBroadcasts(process.env.YOUTUBE_DATA_API_KEY?.trim() || ''),
  ['broadcast-status-v1'],{revalidate:broadcastRefreshSeconds},
);

export async function GET() {
  if (!process.env.YOUTUBE_DATA_API_KEY?.trim()) return new Response(null,{status:204});
  return Response.json(await snapshot(),{headers:{'Cache-Control':'private, no-store'}});
}
