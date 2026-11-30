import { DurableObject } from "cloudflare:workers";
import { QuotaCoordinator as QuotaCoordinatorCore } from "./quota-coordinator.mjs";

// Cloudflare Durable Object adapter. The core remains Node-testable; this exported
// class is the actual SQLite-backed namespace class bound by the Worker.
export class QuotaCoordinator extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.coordinator = new QuotaCoordinatorCore(ctx, env);
  }

  fetch(request) {
    return this.coordinator.fetch(request);
  }
}
