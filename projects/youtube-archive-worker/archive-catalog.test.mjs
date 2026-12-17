import test from "node:test";
import assert from "node:assert/strict";
import {metadata,naming} from "./archive-catalog.mjs";
test("stream time takes precedence over publication, crossing Moscow midnight",()=>{
 const item={snippet:{channelId:"owner",title:"Стрим",publishedAt:"2026-11-30T12:00:00Z"},liveStreamingDetails:{actualStartTime:"2026-12-01T22:15:02Z"}};
 assert.equal(metadata(item,"other",0),null);
 const base="abcdefghijk.ru.hash.digest.srt";
 const live=naming(metadata(item,"owner",0),base);
 assert.equal(live.name,"2026-12-02_01-15-02_MSK_live_strim_"+base);
 assert.match(live.label,/Стрим/);
 delete item.liveStreamingDetails;
 const regular=metadata(item,"owner",0);
 assert.equal(regular.actualStartTime,null);
 assert.match(naming(regular,base).name,/^2026-11-30_15-00-00_MSK_published_/);
 assert.equal(naming(null,base).name,base);
});
