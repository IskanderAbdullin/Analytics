import {run} from "./archive-continuous.mjs";
import { DurableObject } from "cloudflare:workers";
import { ArchiveConsentStore } from "./archive-consent.mjs";

// Do not deploy or add the binding until the policy and release gates are met.
export class ArchiveConsent extends DurableObject {
  constructor(ctx,env){super(ctx,env);this.store=new ArchiveConsentStore(ctx.storage,env)}
  async enableArchive(refreshToken){
    if(this.running)throw Error("busy");
    const previous=await this.ctx.storage.get("grant");
    if(previous&&!previous.refreshToken)throw Error("cleanup pending");
    await this.ctx.storage.put("grant",{owner:this.env.YOUTUBE_OWNER_CHANNEL_ID,refreshToken,checked:Date.now(),accepted:Date.now(),version:1});
  }
  async runArchive(){
    if(this.running)return;
    this.running=true;
    const status={stage:"grant",verified:0};
    try{await run(this.env,this.ctx.storage,status)}
    catch(err){
      if(err.message==="daily quota"){status.stage="quota";return}
      status.error=err.name==="TypeError"?"type":"exception";
      const code=/(?:HTTP |get_|post_)(\d{3})$/.exec(err.message);
      if(!code&&err.name==="TypeError")status.error="type";
      if(code)status.http=Number(code[1]);
      throw err;
    }
    finally{
      this.running=false;
      await this.env.OAUTH_KV.put("ytarchive:scheduled:health",JSON.stringify({...status,at:Date.now()}),{expirationTtl:3600});
    }

  }
  fetch(request){return this.store.fetch(request)}
}
