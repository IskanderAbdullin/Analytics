import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './worker.mjs';
const req=(method,params={},token)=>new Request('https://unit.invalid/mcp',{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:token}:{})},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
test('health and tool discovery',async()=>{assert.equal((await worker.fetch(new Request('https://unit.invalid/healthz'))).status,200);const r=await worker.fetch(req('tools/list'));assert.equal((await r.json()).result.tools.length,5)});
test('private read without token denied',async()=>{assert.equal((await worker.fetch(req('tools/call',{name:'youtube_owner_channels'}))).status,401)});
test('unknown tool cannot fetch arbitrary URL',async()=>{const r=await worker.fetch(req('tools/call',{name:'proxy',arguments:{url:'https://evil.invalid'}},'Bearer fake_test_token'));assert.equal((await r.json()).result.isError,true)});
test('caption read uses fixed GET endpoints and owner check',async()=>{const orig=globalThis.fetch;const vid='a1234567890',ch='UC'+'a'.repeat(22),cap='caption_1';let seen=[];globalThis.fetch=async (url,options)=>{seen.push([url.pathname,options.method]);assert.equal(url.hostname,'www.googleapis.com');assert.equal(options.method,'GET');assert.equal(options.headers.authorization,'Bearer fake_test_token');if(url.pathname.endsWith('/videos'))return Response.json({items:[{id:vid,snippet:{channelId:ch}}]});if(url.pathname.endsWith('/channels'))return Response.json({items:[{id:ch}]});if(url.pathname.endsWith('/captions'))return Response.json({items:[{id:cap,snippet:{videoId:vid}}]});return new Response('1\n00:00:00,000 --> 00:00:01,000\nhello\n')};try{const r=await worker.fetch(req('tools/call',{name:'youtube_owner_caption_download',arguments:{videoId:vid,captionId:cap}},'Bearer fake_test_token'));const result=(await r.json()).result;assert.equal(result.isError,undefined);assert.match(JSON.parse(result.content[0].text).text,/hello/);assert.equal(seen.length,4)}finally{globalThis.fetch=orig}});
test('foreign channel is rejected',async()=>{const orig=globalThis.fetch;globalThis.fetch=async()=>Response.json({items:[]});try{const r=await worker.fetch(req('tools/call',{name:'youtube_owner_uploads',arguments:{channelId:'UC'+'b'.repeat(22)}},'Bearer fake_test_token'));assert.equal((await r.json()).result.isError,true)}finally{globalThis.fetch=orig}});

test('YouTube API rejects upstream redirect and does not forward authorization',async()=>{
 const orig=globalThis.fetch;let calls=0;
 globalThis.fetch=async(url,opts)=>{calls++;assert.equal(url.hostname,'www.googleapis.com');assert.equal(opts.redirect,'manual');return new Response(null,{status:307,headers:{location:'https://untrusted.invalid/'}})};
 try{
  const r=await worker.fetch(req('tools/call',{name:'youtube_owner_channels'},'Bearer fake_test_token'));
  const result=(await r.json()).result;assert.equal(result.isError,true);assert.match(result.content[0].text,/Unexpected upstream redirect/);assert.equal(calls,1);
 }finally{globalThis.fetch=orig}
});

test('owner caption census batches 50 IDs, preserves order and distinguishes hints and missing metadata',async()=>{
 const orig=globalThis.fetch,ch='UC'+'a'.repeat(22),ids=Array.from({length:50},(_,i)=>String(i).padStart(11,'0'));let calls=[];
 globalThis.fetch=async(url,options)=>{
  assert.equal(url.hostname,'www.googleapis.com');assert.equal(options.method,'GET');assert.equal(options.redirect,'manual');calls.push(url.pathname);
  if(url.pathname.endsWith('/channels'))return Response.json({items:[{id:ch}]});
  assert.equal(url.pathname,'/youtube/v3/videos');assert.equal(url.searchParams.get('id'),ids.join(','));assert.match(url.searchParams.get('fields'),/contentDetails\(caption,duration\)/);
  return Response.json({items:[{id:ids[1],snippet:{channelId:ch,title:'not included'},contentDetails:{caption:'false'},status:{privacyStatus:'private'}},{id:ids[0],snippet:{channelId:ch},contentDetails:{caption:'true',duration:'PT1H'},status:{privacyStatus:'unlisted'}},{id:ids[3],snippet:{channelId:ch},contentDetails:{}}]});
 };
 try{
  const result=(await (await worker.fetch(req('tools/call',{name:'youtube_owner_caption_census',arguments:{videoIds:ids}},'Bearer fake_test_token'),{allowedChannel:ch})).json()).result;
  assert.equal(result.isError,undefined);const data=JSON.parse(result.content[0].text);assert.equal(data.items.length,50);assert.deepEqual(data.items.map(v=>v.videoId),ids);
  assert.deepEqual(data.items.slice(0,4).map(v=>[v.metadataStatus,v.captionHint]),[['metadata_seen','true'],['metadata_seen','false'],['metadata_unavailable','unknown'],['metadata_seen','unknown']]);
  assert.equal(data.items[0].duration,'PT1H');assert.equal(data.items[0].privacyStatus,'unlisted');assert.equal(data.items[1].title,undefined);assert.equal(calls.length,2);
 }finally{globalThis.fetch=orig}
});
test('caption census validates request and requires owner binding before network',async()=>{
 const orig=globalThis.fetch,ch='UC'+'a'.repeat(22),vid='a'.repeat(11);let calls=0;globalThis.fetch=async()=>{calls++;throw new Error('unexpected network')};
 try{
  for(const args of [{videoIds:[]},{videoIds:[vid,vid]},{videoIds:['invalid']},{videoIds:Array.from({length:51},(_,i)=>String(i).padStart(11,'0'))},{videoIds:[vid],channelId:ch}]){
   const result=(await (await worker.fetch(req('tools/call',{name:'youtube_owner_caption_census',arguments:args},'Bearer fake_test_token'),{allowedChannel:ch})).json()).result;assert.equal(result.isError,true);
  }
  const r=await worker.fetch(req('tools/call',{name:'youtube_owner_caption_census',arguments:{videoIds:[vid]}},'Bearer fake_test_token'));
  assert.equal((await r.json()).result.isError,true);assert.equal(calls,0);
 }finally{globalThis.fetch=orig}
});
test('caption census rejects foreign, duplicate or unexpected returned video metadata without releasing rows',async()=>{
 const orig=globalThis.fetch,ch='UC'+'a'.repeat(22),vid='a'.repeat(11);
 try{
  for(const items of [[{id:vid,snippet:{channelId:'UC'+'b'.repeat(22)}}],[{id:'b'.repeat(11),snippet:{channelId:ch}}],[{id:vid,snippet:{channelId:ch}},{id:vid,snippet:{channelId:ch}}]]){
   globalThis.fetch=async(url)=>url.pathname.endsWith('/channels')?Response.json({items:[{id:ch}]}):Response.json({items});
   const r=await worker.fetch(req('tools/call',{name:'youtube_owner_caption_census',arguments:{videoIds:[vid]}},'Bearer fake_test_token'),{allowedChannel:ch});
   const result=(await r.json()).result;assert.equal(result.isError,true);assert.equal(result.content[0].text,'Video metadata outside this grant');
  }
 }finally{globalThis.fetch=orig}
});

test('owner uploads retains page and enriches only its distinct owned IDs',async()=>{
 const orig=globalThis.fetch,ch='UC'+'a'.repeat(22),a='a'.repeat(11),b='b'.repeat(11);let calls=[];
 const page={kind:'youtube#playlistItemListResponse',nextPageToken:'next',pageInfo:{totalResults:3},items:[a,b,a].map(videoId=>({snippet:{channelId:ch,resourceId:{videoId}},contentDetails:{videoId},status:{privacyStatus:'private'}}))};
 globalThis.fetch=async(url,opts)=>{
  calls.push(url.pathname);assert.equal(url.hostname,'www.googleapis.com');assert.equal(opts.method,'GET');
  if(url.pathname.endsWith('/channels'))return Response.json({items:[{id:ch,contentDetails:{relatedPlaylists:{uploads:'fixturePlaylist'}}}]});
  if(url.pathname.endsWith('/playlistItems'))return Response.json(page);
  assert.equal(url.searchParams.get('id'),a+','+b);
  return Response.json({items:[{id:a,snippet:{channelId:ch},contentDetails:{caption:'true',duration:'PT1H'},status:{privacyStatus:'private'}}]});
 };
 try{
  const r=await worker.fetch(req('tools/call',{name:'youtube_owner_uploads',arguments:{channelId:ch}},'Bearer fake_test_token'),{allowedChannel:ch});
  const result=(await r.json()).result;assert.equal(result.isError,undefined);
  const data=JSON.parse(result.content[0].text);
  assert.deepEqual(data.items,page.items);assert.equal(data.nextPageToken,'next');
  assert.equal(data.captionCensus.status,'complete');
  assert.deepEqual(data.captionCensus.items.map(v=>[v.videoId,v.captionHint,v.metadataStatus]),[[a,'true','metadata_seen'],[b,'unknown','metadata_unavailable']]);
  assert.equal(calls.length,3);
 }finally{globalThis.fetch=orig}
});
test('owner uploads refuses mismatched channel or metadata and never releases foreign rows',async()=>{
 const orig=globalThis.fetch,ch='UC'+'a'.repeat(22),other='UC'+'b'.repeat(22),vid='a'.repeat(11);
 try{
  for(const variant of ['playlist_owner','resource_owner','identity','metadata_owner']){
   let seen=0;globalThis.fetch=async(url)=>{
    if(url.pathname.endsWith('/channels'))return Response.json({items:[{id:ch,contentDetails:{relatedPlaylists:{uploads:'fixturePlaylist'}}}]});
    if(url.pathname.endsWith('/playlistItems'))return Response.json({items:[{snippet:{channelId:variant==='playlist_owner'?other:ch,videoOwnerChannelId:variant==='resource_owner'?other:ch,resourceId:{videoId:variant==='identity'?'b'.repeat(11):vid}},contentDetails:{videoId:vid}}]});
    seen++;return Response.json({items:[{id:vid,snippet:{channelId:other}}]});
   };
   const r=await worker.fetch(req('tools/call',{name:'youtube_owner_uploads',arguments:{channelId:ch}},'Bearer fake_test_token'),{allowedChannel:ch});
   assert.equal((await r.json()).result.isError,true);assert.equal(seen,variant==='metadata_owner'?1:0);
  }
 }finally{globalThis.fetch=orig}
});
test('empty owned upload page makes no metadata request',async()=>{
 const orig=globalThis.fetch,ch='UC'+'a'.repeat(22);let calls=0;
 globalThis.fetch=async(url)=>{calls++;return url.pathname.endsWith('/channels')?Response.json({items:[{id:ch,contentDetails:{relatedPlaylists:{uploads:'fixturePlaylist'}}}]}):Response.json({items:[]})};
 try{const r=await worker.fetch(req('tools/call',{name:'youtube_owner_uploads',arguments:{channelId:ch}},'Bearer fake_test_token'),{allowedChannel:ch});const data=JSON.parse((await r.json()).result.content[0].text);assert.deepEqual(data.captionCensus,{status:'complete',items:[]});assert.equal(calls,2)}finally{globalThis.fetch=orig}
});
