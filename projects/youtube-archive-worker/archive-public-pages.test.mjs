import test from "node:test";
import assert from "node:assert/strict";
import {entry} from "./archive-continuous.mjs";
import {ORIGIN} from "./oauth-logic.mjs";
test("public archive documents work without credentials or a queue",async()=>{
 for(const path of ["/archive/privacy","/archive/terms"]){
  const res=await entry(new Request(ORIGIN+path),{});
  assert.equal(res.status,200);
  const body=await res.text();
  assert.match(body,/YouTube/);
  assert.ok(body.includes("/archive/start"));
  assert.doesNotMatch(body,/<form/);
  if(path.endsWith("privacy"))assert.ok(body.includes("mailto:allshortsmedia@gmail.com"));
 }
});
