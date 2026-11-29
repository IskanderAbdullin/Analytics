import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './worker.mjs';
const req=(method,params={},token)=>new Request('https://unit.invalid/mcp',{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:token}:{})},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
test('health and tool discovery',async()=>{assert.equal((await worker.fetch(new Request('https://unit.invalid/healthz'))).status,200);const r=await worker.fetch(req('tools/list'));assert.equal((await r.json()).result.tools.length,4)});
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
