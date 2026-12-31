import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  broadcastEmbed,broadcastKind,broadcastPlaylist,broadcastRefreshSeconds,chungnamStations,
  defaultStations,maxStations,recoveryDelay,restoreStations,stations,
} from './news-broadcasts';
import {readBroadcasts} from './news-broadcasts-status';

test('Chungnam uses the three regional stations plus two national stations, preserving the default wall',()=>{
  assert.deepEqual(chungnamStations.map(s=>s.key),['kbs-dj','mbc-dj','tjb','ytn','yonhap']);
  assert.deepEqual(restoreStations(null),defaultStations);
  assert.deepEqual(restoreStations(['bad','mbc-dj','mbc-dj','mbc']).map(s=>s.name),['대전MBC','MBC 뉴스']);
  assert.equal(restoreStations(stations.map(s=>s.key)).length,maxStations);
  assert.equal(new Set(stations.map(s=>s.id)).size,12);
  for (const station of stations) {
    assert.match(station.id,/^UC[\w-]{22}$/);
    const player=new URL(broadcastEmbed(station,'https://example.com'));
    assert.equal(player.searchParams.get('autoplay'),'0');
    assert.equal(player.searchParams.get('list'),broadcastPlaylist(station));
  }
});

test('only a verified matching channel, video and recent status can be labeled live',async()=>{
  const station=chungnamStations[0];
  const ids=['aaA00000001','aaA00000002','aaA00000003','aaA00000004'];
  let requests=0;
  const fixture=(async(target:URL)=>{
    requests++;
    if (target.pathname.endsWith('playlistItems')) {
      const list=target.searchParams.get('playlistId');
      if (list!==broadcastPlaylist(station)) throw Error('unavailable');
      return Response.json({items:ids.map(videoId=>({contentDetails:{videoId}}))});
    }
    assert.equal(target.searchParams.get('id'),ids.join(','));
    const row=(index:number,liveBroadcastContent:string,channelId:string=station.id)=>({
      id:ids[index],snippet:{channelId,liveBroadcastContent},
    });
    return Response.json({items:[
      row(0,'live'),{...row(1,'none'),liveStreamingDetails:{actualEndTime:'2026-12-30T20:00:00Z'}},
      row(2,'upcoming'),row(3,'live',stations[0].id),
    ]});
  }) as unknown as typeof fetch;
  assert.deepEqual((await readBroadcasts('',fixture)).items,[]);
  assert.equal(requests,0);
  const result=await readBroadcasts('test',fixture);
  assert.equal(requests,stations.length+1);
  const urls=ids.map(id=>'https://www.youtube.com/watch?v='+id);
  assert.deepEqual(urls.map(url=>broadcastKind(station,url,result)),['생방송','다시보기','방송 예정',undefined]);
  assert.equal(broadcastKind(stations[0],urls[0],result),undefined);
  assert.equal(broadcastKind(station,urls[0],result,result.checkedAt+broadcastRefreshSeconds*1000+1),undefined);
  assert.equal(broadcastKind(station,'',result),undefined);
  assert.equal(broadcastKind(station,urls[0]),undefined);
});

test('a buffering or ended tile has a grace period then stops after two automatic reconnects',()=>{
  for (const reason of ['ended','buffering','timeout'] as const) {
    const initial=recoveryDelay(reason,0)!;
    assert.ok(initial>=5000);
    assert.ok(recoveryDelay(reason,1)!>initial);
    assert.equal(recoveryDelay(reason,2),null);
  }
});
