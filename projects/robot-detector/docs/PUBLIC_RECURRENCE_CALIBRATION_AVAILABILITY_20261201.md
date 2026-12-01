# Calibration availability under the frozen all-controls maximum — 2026-12-01

Status: **source-free mathematical diagnostic**, not a new calibration or scientific release. Parent [#97](https://github.com/IskanderAbdullin/Analytics/issues/97), master [#72](https://github.com/IskanderAbdullin/Analytics/issues/72). Do not change the active #103/#104/#108/#109/#110 acceptance chain or original source results.

## Question and scope

The prior [paired coverage audit](PUBLIC_RECURRENCE_PAIRED_COVERAGE_AUDIT_20261201.md) found only 4/59 completely scored calibration blocks; all 58 missing cases across 55 blocks would need to be resolved without changing the frozen coverage rules for a finite threshold. The additional question is prospective: even if the future source has high coverage, how likely is the *original design* to yield a finite threshold? This is sensitivity analysis with hypothetical fixed population completeness, not a fitted estimate or a recommendation to change thresholds.

The immutable [registered protocol](https://github.com/IskanderAbdullin/Analytics/blob/c1f5b98917e01b5358297b970b42bf9f54372005/projects/robot-detector/research/public_recurrence_source_study_precommit_20261130.json) (Git blob f47659c38d4f88b1f2a7ff8b4d06495cc60b6008) allocates 59 calibration seed blocks without replacement from M=2,147,483,549. Each block is the maximum of four registered control cohorts, with failed/abstaining control mapped to positive infinity. Assume fixed code/environment and that a fully scored block has a finite score. Let G be the number of seed blocks in this population for which **all four** controls would score. No within-block independence is assumed.

The finite-threshold event is exactly that every sampled seed is from those G blocks, hence

    P(finite threshold | G, M, n) = C(G,n)/C(M,n) = product_{i=0}^{n-1} (G-i)/(M-i)

for G>=n, and zero otherwise. This is a design-conditional probability; it is not a market coverage estimate. The original upper risk tolerance is alpha=1/20, delta=1/20, with K=floor((M-n)/20)+1 and bound C(M-K,n)/C(M,n). The risk calculation and availability calculation concern different events.

## Executed results

| Hypothetical complete-block fraction (G=floor(q*M)) | P(finite) for n=59 |
|---:|---:|
| 95% | 0.04849452244449822 |
| 99% | 0.5526834648921354 |
| 99.5% | 0.7439808537895987 |
| 99.9% | 0.942678928720284 |
| 99.95% | 0.9709237082593841 |
| 99.99% | 0.9941170598362684 |

Exact integer comparison at target probabilities:

| Required P(finite) | Minimum G | Required complete-block percentage (rounded) |
|---:|---:|---:|
| 50% | 2,122,401,981 | 98.832048% |
| 80% | 2,139,376,904 | 99.622505% |
| 90% | 2,143,652,057 | 99.821582% |
| 95% | 2,145,617,386 | 99.913100% |
| 99% | 2,147,117,768 | 99.982967% |

At the 95% target, G=2,145,617,386 passes and G-1 fails by exact integer comparison. The count of hypothetically incomplete population blocks can be at most 1,866,163 of M. The original risk bound for n=58 is 0.051046870171139465 (fails <=0.05), for n=59 is 0.04849452665188576 (passes), and for n=60 is 0.04606980030800044. Raising n makes the maximum-rule risk bound smaller but makes finite-threshold availability worse at a fixed G<M. Simply lowering n to 58 is not consistent with the original risk target.

For intuition only, if the four cohorts had identical independent eligibility probability c and all 236 case eligibilities were independent, P(finite)=c^236. At c=.95/.99/.999 this is 0.000005530582/0.093305217/0.789687423. That *additional* independence model is not assumed for the real paired seed-block design; these are illustrative values only. Do not pool the dependent repeats as independent trials or infer actual G from these hypothetical scenarios.

## Reproduce (Node.js, no source data or network)

The following arithmetic was executed in the connector JavaScript environment on 2026-12-01. Seven assertions passed; comparisons are exact BigInt products. Conversion to decimal is for display only. No full project test suite, source simulation, new seed, private label, live order or market acquisition was used.

```js
const N=2147483549n;
const product=(a,b,n)=>{
  if (a<BigInt(n)) return [0n,1n];
  let num=1n,den=1n;
  for(let i=0n;i<BigInt(n);i++){num*=a-i;den*=b-i}
  return [num,den];
};
const ge=(p,a,b)=>p[0]*BigInt(b)>=p[1]*BigInt(a);
const le=(p,a,b)=>p[0]*BigInt(b)<=p[1]*BigInt(a);
const decimal=p=>{
  if(!p[0]) return 0;
  const a=p[0].toString(),b=p[1].toString();
  return Math.exp(Math.log(Number(a.slice(0,15)))-
    Math.log(Number(b.slice(0,15)))+(a.length-b.length)*Math.LN10);
};
const risk=n=>product(N-((N-BigInt(n))/20n+1n),N,n);
const minComplete=(n,a,b)=>{
  let l=BigInt(n),h=N;
  while(l<h){const m=(l+h)/2n;if(ge(product(m,N,n),a,b))h=m;else l=m+1n}
  return l;
};
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
check(!le(risk(58),1,20),"n58 should fail");
check(le(risk(59),1,20),"n59 should pass");
const m95=minComplete(59,95,100);
check(ge(product(m95,N,59),95,100),"minimal meets");
check(!ge(product(m95-1n,N,59),95,100),"previous fails");
const rows=[9500,9900,9950,9990,9995,9999].map(q=>{
  const g=N*BigInt(q)/10000n;
  return {q:q/10000,G:String(g),p:decimal(product(g,N,59))};
});
check(rows.every((r,i)=>i===0||r.p>rows[i-1].p),"monotonic coverage");
check(decimal(risk(59))<decimal(risk(58)),"decreasing risk");
check(decimal(product(N*99n/100n,N,60))<
      decimal(product(N*99n/100n,N,59)),"decreasing availability with n");
console.log({rows,minimum:[50,80,90,95,99].map(a=>({
  target:a/100,G:String(minComplete(59,a,100)),
  q:Number(minComplete(59,a,100))/Number(N)
})),risk:[58,59,60].map(n=>[n,decimal(risk(n))])});
```

## Interpretation and next action

Coverage is an explicit *design feasibility* gate, separate from discrimination, statistical error control and calibration. Keep the original 660-attempt negative study, infinity threshold, and no-alarm result unchanged. A future version should first establish prospective source integrity and full-block eligibility as its own registered endpoint, then declare and freeze its error control, scoring, calibration and independent allocation; a finite threshold alone will not establish power. No alternative threshold or sample-size change is accepted by this note. No new source use until the current input-integrity acceptance chain is reconciled. No real-market FDR, physical ownership or trading claim.

Evidence of this note: exact prior protocol above; executed seven arithmetic assertions. Full suite and official pinned Lab Control record/validate for this new diagnostic are separate from prior #110 evidence and pending at initial publication.

## Exact published-head verification and official Lab Control

On Windows 11, clean checkout `43133e249cf2d70c9f23c7810beb2cae81e73635`, verified report blob `031c67f5e6986e96325717faae47792324940c35`. Extracted the exact fenced JS to a separate Workspace file and executed Node v24.21.0; **7/7 assertions, exit 0**, UTC 18:43:57.3898692–18:43:57.5919498. All integers and displayed probabilities match (last-bit floating display differences only). No project source changes. Official Lab module extracted from genuine Robots pin 41479a1114a3a55670017dad33ff5bc6e72f2434; universal_lab.py, both schemas and requirements matched their exact Git blobs. Python 3.9.7/jsonschema 4.25.1: record and validate exit 0, **19 events**, UTC 18:44:35.3716188. [Published exact event](https://github.com/IskanderAbdullin/Analytics/blob/f141a8f5cf6464af48d776e0e67501263e92d82b/reports/osengine-lab/events/20261201T184433451253Z-aa1ee15e-4396-4b24-ba72-bbff1a720c09.json), blob e1cd10ccbdb0699645af2c71d4d7823caaa4d620 matches local generated file. Earlier environment problems (cloud GitHub DNS, initial Windows device lookup, archive argument/line-ending mismatch) were resolved using authorized research device and exact Git objects, without global changes. Full project suite and new source runs were not performed for this mathematical-only stage.
