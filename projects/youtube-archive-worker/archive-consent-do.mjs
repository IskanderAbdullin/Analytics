import { DurableObject } from "cloudflare:workers";
import { ArchiveConsentStore } from "./archive-consent.mjs";

// Do not deploy or add the binding until the policy and release gates are met.
export class ArchiveConsent extends DurableObject {
  constructor(ctx,env){super(ctx,env);this.store=new ArchiveConsentStore(ctx.storage,env)}
  fetch(request){return this.store.fetch(request)}
}
