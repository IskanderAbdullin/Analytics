// Read only exact public notice bytes. The full notice is deliberately
// bundled and larger than the legacy inline policy limit.
import {createHash} from "node:crypto";
import {MAX_NOTICE_BYTES} from "./archive-policy-publication.mjs";
import {FULL_ARCHIVE_NOTICE_BYTES,FULL_ARCHIVE_POLICY} from "./archive-full-notice.mjs";
export async function verifyPublishedArchiveNotice(response,expected,{full=false}={}){
 if(response?.status!==200||!response.headers.get("content-type")?.startsWith("text/plain"))throw Error("Published policy unavailable");
 if(typeof expected!=="string"||!/^[a-f0-9]{64}$/.test(expected)||(full&&expected!==FULL_ARCHIVE_POLICY.sha256))throw Error("Expected published policy identity invalid");
 const reader=response.body?.getReader();if(!reader)throw Error("Published policy body unavailable");
 const sha=createHash("sha256"),max=full?FULL_ARCHIVE_NOTICE_BYTES:MAX_NOTICE_BYTES;let size=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max)throw Error("Published policy too large");sha.update(value)}
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
 if(size===0||(full&&size!==FULL_ARCHIVE_NOTICE_BYTES)||sha.digest("hex")!==expected)throw Error("Published policy bytes differ");
 return {size};
}
