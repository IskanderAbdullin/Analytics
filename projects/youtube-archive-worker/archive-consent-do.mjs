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
    try{await run(this.env,this.ctx.storage)}
    catch(err){if(err.message!=="daily quota")throw err}
    finally{this.running=false}
  }
  fetch(request){return this.store.fetch(request)}
}
