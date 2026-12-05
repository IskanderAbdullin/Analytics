import { DurableObject } from "cloudflare:workers";
import { QuotaCoordinator as QuotaCoordinatorCore } from "./quota-coordinator.mjs";
import {runProductionFullArchiveTick} from "./archive-full-scheduled.mjs";

// Cloudflare Durable Object adapter. The core remains Node-testable; this exported
// class is the actual SQLite-backed namespace class bound by the Worker.
export class QuotaCoordinator extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.coordinator = new QuotaCoordinatorCore(ctx, env);
    // Versioned incident reconciliation before this instance accepts any request.
    // All work stays within local storage; no external network or source request.
    ctx.blockConcurrencyWhile(async () => {
      await this.coordinator.reconcileApprovedHistoricalLease();
    });
  }

  async fetch(request) {
    const url=new URL(request.url);
    if(url.pathname==="/full-scheduled"){
      const invalid=()=>Response.json({error:"invalid_full_schedule_request"},{status:404});
      if(url.origin!=="https://quota.internal"||url.search||request.method!=="POST")return invalid();
      // workerd may represent an empty POST as a zero-byte stream rather
      // than null. Reject any actual bytes, without buffering caller data.
      if(request.headers.has("content-length")&&request.headers.get("content-length")!=="0")return invalid();
      if(request.body){
        const reader=request.body.getReader();
        try{const first=await reader.read();if(!first.done){await reader.cancel();return invalid()}}
        catch{return invalid()}finally{reader.releaseLock()}
      }
      try{return Response.json(await runProductionFullArchiveTick(this.coordinator,this.env),{headers:{"cache-control":"no-store"}})}catch{return Response.json({error:"full_maintenance_failed"},{status:503,headers:{"cache-control":"no-store"}})}
    }
    return this.coordinator.fetch(request);
  }
}
