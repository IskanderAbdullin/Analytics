import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {archiveMethod} from "./archive-continuous.mjs";
test("scheduled archive cannot issue destructive requests",()=>{
 for(const m of ["GET","POST","PATCH"])assert.equal(archiveMethod(m),m);
 for(const m of ["DELETE","delete","PUT"])assert.throws(()=>archiveMethod(m));
 for(const file of ["archive-continuous","archive-catalog"]){
  const src=readFileSync(new URL("./"+file+".mjs", import.meta.url),"utf8");
  assert.doesNotMatch(src,/DELETE|deleteAll\(|delete grant\.refreshToken/);
 }
});
