// Source-free hypothetical finite-population diagnostic; not empirical power or source authorization.
// Predeclared: https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7424979155
// Node.js; standard library only. All combinatoric comparisons are exact BigInt.

function choose(n,k){if(typeof n!=="bigint"||!Number.isSafeInteger(k)||n<0n||k<0)throw Error("bad count");if(BigInt(k)>n)return 0n;let v=1n;for(let j=1;j<=k;j++)v=v*(n-BigInt(j)+1n)/BigInt(j);return v}

function validate(M,n,A,B,C,k){if([M,A,B,C].some(x=>typeof x!=="bigint")||M<=0n||[A,B,C].some(x=>x<0n||x>M)||!Number.isSafeInteger(n)||n<1||n>1000||BigInt(n)>M||!Number.isSafeInteger(k)||k<0||k>n||C>A||C>B||A+B-C>M)throw Error("invalid population or overlap")}

function jointNumerator(M,n,A,B,C,k){validate(M,n,A,B,C,k);let out=0n;for(let i=k;i<=n;i++)out+=choose(B-C,i)*choose(M-A-B+C,n-i);return out}

function overlapBounds(M,A,B){return [A+B>M?A+B-M:0n,A<B?A:B]}

function decimal(a,b,d=12){return Number(a*10n**BigInt(d)/b)/10**d}

function maxNeg(M,n,targetNum,targetDen){const den=choose(M,n);let l=0n,h=M+1n;while(h-l>1n){let m=(l+h)/2n;if(choose(M-m,n)*targetDen>=den*targetNum)l=m;else h=m}return l}

function brute(M,n,A,B,C,k){let hits=0n,total=0n;for(let mask=0;mask<(1<<M);mask++){let num=0,neg=0,pos=0;for(let i=0;i<M;i++)if(mask&(1<<i)){num++;if(i<A)neg++;if(i<C||(i>=A&&i<A+B-C))pos++}if(num===n){total++;if(!neg&&pos>=k)hits++}}return [hits,total]}

function run(){let checks=0;function ok(b,msg){if(!b)throw Error(msg);checks++}
let cases=0;
for(let M=1;M<=7;M++)for(let A=0;A<=M;A++)for(let B=0;B<=M;B++)for(let C=Math.max(0,A+B-M);C<=Math.min(A,B);C++)for(let n=1;n<=M;n++)for(let k=0;k<=n;k++){let [h,t]=brute(M,n,A,B,C,k);ok(jointNumerator(BigInt(M),n,BigInt(A),BigInt(B),BigInt(C),k)===h&&choose(BigInt(M),n)===t,"exhaustive mismatch");cases++}
const M=2147483490n,n=60,k=48,D=choose(M,n),rows=[];
for(const a of [0,1,5,10,20,50])for(const b of [800,900,950]){
const A=M*BigInt(a)/1000n,B=M*BigInt(b)/1000n,[lo,hi]=overlapBounds(M,A,B),lower=jointNumerator(M,n,A,B,hi,k),upper=jointNumerator(M,n,A,B,lo,k),p0=choose(M-A,n),p1=jointNumerator(M,n,0n,B,0n,k);
ok(lower<=upper&&upper<=p0&&upper<=p1,"bounds");
const mid=(lo+hi)/2n,midP=jointNumerator(M,n,A,B,mid,k);
ok(lower<=midP&&midP<=upper,"overlap monotonic");
if(a===0)ok(lower===upper&&upper===p1,"zero negative");
rows.push({negative_per_thousand:a,positive_per_thousand:b,lower:decimal(lower,D),upper:decimal(upper,D),zero_negative:decimal(p0,D),positive_marginal:decimal(p1,D)})
}
const limits=[];for(const t of [8n,9n]){const A=maxNeg(M,n,t,10n);ok(choose(M-A,n)*10n>=D*t&&choose(M-A-1n,n)*10n<D*t,"integer boundary");limits.push({target:Number(t)/10,max_negative_count:String(A),rate:decimal(A,M),next_count:String(A+1n)})}
let rejected=0;for(const args of [[M,n,1n,2n,2n,k],[M,n,-1n,2n,0n,k],[M,n,0n,M+1n,0n,k],[M,n,0n,0n,0n,61],[M,0,0n,0n,0n,0],[M,n,0,0n,0n,k]]){try{jointNumerator(...args)}catch(e){rejected++}}ok(rejected===6,"malformed inputs");
return {checks,exhaustive_cases:cases,rows,limits}}

console.log(JSON.stringify(run(), null, 2));
