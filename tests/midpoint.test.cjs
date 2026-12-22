const {test}=require('node:test');
const assert=require('node:assert/strict');
const {RedisModel}=require('./redis-model.cjs');
process.env.UPSTASH_REDIS_REST_URL='https://redis.test.invalid';
process.env.UPSTASH_REDIS_REST_TOKEN='dummy-test-token';
const identity={Alice:{uid:'alice',username:'Alice'},Bob:{uid:'bob',username:'Bob'},Carol:{uid:'carol',username:'Carol'},Diana:{uid:'diana',username:'Diana'},Eve:{uid:'eve',username:'Eve'},Impostor:{uid:'eve',username:'Bob'}};
async function isolated(fn){const db=new RedisModel(),restore=db.install(),redisFetch=global.fetch;global.fetch=async(url,opt)=>String(url)==='https://api.minepi.com/v2/me'?{ok:true,json:async()=>identity[opt.headers.Authorization.slice(7)]}:redisFetch(url,opt);try{const store=await import('../lib/store.js');for(const u of Object.values(identity).slice(0,5))await store.rememberUser(u);await fn(db,store)}finally{restore()}}
async function invoke(path,who,body={},method='POST',query={}){const {default:h}=await import('../api/'+path+'.js');const r={statusCode:200,setHeader(){},status(n){this.statusCode=n;return this},json(d){this.data=d;return this}};await h({method,body,query,headers:{authorization:'Bearer '+who}},r);return r;}
const request={title:'Bills',equalTotal:'10.0000000',participants:[{username:'Bob'},{username:'Carol'},{username:'Diana'}],dueDate:'2027-01-31',frequency:'monthly',operationId:'fixture-group-operation-1'};
test('exact split, private receipt, retries and reuse',()=>isolated(async(db)=>{
 const r=await invoke('splits','Alice',request);assert.equal(r.statusCode,201,JSON.stringify(r.data));assert.deepEqual(r.data.ious.map(x=>x.amount),[3.3333334,3.3333333,3.3333333]);assert.equal(r.data.ious.reduce((n,x)=>n+Math.round(x.amount*1e7),0),100000000);
 const retry=await invoke('splits','Alice',request);assert.deepEqual(retry.data,r.data);
 assert.equal((await invoke('splits','Alice',{...request,title:'Different'})).statusCode,409);
 const id=r.data.ious[0].id;
 for(const who of ['Eve','Carol','Impostor'])assert.equal((await invoke('iou-detail',who,{},'GET',{id})).statusCode,403);
 const b=(await invoke('iou-detail','Bob',{},'GET',{id})).data.iou;assert.equal(b.amount,3.3333334);assert.deepEqual(b.split,{title:'Bills'});assert.ok(!JSON.stringify(b.history).includes('participantCount'));
 const list=(await invoke('ious','Bob',{},'GET')).data.ious;assert.equal(list.length,1);assert.deepEqual(list[0].split,{title:'Bills'});
 const groupId=r.data.split.groupId;
 assert.equal((await invoke('splits','Eve',{...request,reuseGroupId:groupId,operationId:'fixture-group-operation-2'})).statusCode,403);
 const reused=await invoke('splits','Alice',{...request,reuseGroupId:groupId,operationId:'fixture-group-operation-2',equalTotal:'12'});assert.equal(reused.statusCode,201);assert.equal(reused.data.split.groupId,groupId);assert.deepEqual(reused.data.ious.map(x=>x.amount),[4,4,4]);
}));
test('dispute, mutually agreed reminders, partial and recurring share',()=>isolated(async(db)=>{
 const r=await invoke('splits','Alice',request),id=r.data.ious[0].id;
 const detail=(who,action,extra={})=>invoke('iou-detail',who,{id,action,...extra});
 const act=(who,action)=>invoke('iou-action',who,{id,action});
 assert.equal((await detail('Alice','dispute_share',{text:'wrong'})).statusCode,409);
 assert.equal((await detail('Bob','dispute_share',{text:'check rounding'})).data.iou.status,'disputed');
 assert.equal((await act('Bob','claim_paid')).statusCode,409);
 assert.equal((await detail('Alice','send_reminder')).statusCode,409);
 assert.equal((await act('Alice','accept')).statusCode,409);
 assert.equal((await act('Bob','accept')).data.status,'accepted');
 assert.equal((await detail('Bob','set_reminder_consent',{enabled:true})).data.iou.reminderConsent.agreed,false);
 assert.equal((await detail('Alice','send_reminder')).statusCode,409);
 assert.equal((await detail('Alice','set_reminder_consent',{enabled:true})).data.iou.reminderConsent.agreed,true);
 assert.equal((await detail('Alice','send_reminder')).statusCode,200);
 assert.equal((await detail('Alice','send_reminder')).statusCode,429);
 assert.equal((await detail('Bob','set_reminder_consent',{enabled:false})).statusCode,200);
 assert.equal((await detail('Alice','send_reminder')).statusCode,409);
 assert.equal((await detail('Bob','claim_partial',{amount:'1'})).statusCode,200);
 assert.equal((await act('Bob','claim_paid')).statusCode,409);
 assert.equal((await detail('Bob','confirm_partial')).statusCode,409);
 const paid=(await detail('Alice','confirm_partial')).data.iou;assert.equal(paid.remainingAmount,2.3333334);assert.equal(paid.paidAmount,1);
 assert.equal((await act('Bob','claim_paid')).statusCode,200);
 assert.equal((await detail('Alice','set_reminder_consent',{enabled:false})).statusCode,200);
 const done=await act('Alice','confirm_paid');assert.equal(done.statusCode,200);
 const next=JSON.parse(db.get('iiou:iou:'+done.data.nextIouId));assert.equal(next.status,'proposed');assert.equal(next.dueDate,'2027-02-28');assert.equal(next.split.groupId,r.data.split.groupId);assert.deepEqual(next.reminderConsent,{creator:false,counterparty:false});assert.equal(next.partialPayments.length,0);
}));
test('atomic batch rejects malformed index before writing any share',()=>isolated(async(db)=>{
 db.string('iiou:user:carol:ious','bad-index');const r=await invoke('splits','Alice',request);assert.equal(r.statusCode,503);
 assert.equal(Object.keys(db.db).filter(k=>k.startsWith('iiou:iou:')).length,0);
 assert.equal(Object.keys(db.db).filter(k=>k.startsWith('iiou:split-operation:')).length,0);
}));
test('precision validation',async()=>{const {piUnits,equalShares}=await import('../lib/agreement-access.js');assert.throws(()=>piUnits('1.00000001'));assert.throws(()=>equalShares('0.0000001',3));assert.deepEqual(equalShares('0.0000003',3),[1e-7,1e-7,1e-7]);});

test('split form recovers the original committed receipt after response loss and throttled retry',()=>isolated(async(db)=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
 const lines=html.split('\n'),line=prefix=>{const source=lines.find(l=>l.startsWith(prefix));assert.ok(source,prefix);return source};
 const nodes=new Map(),$=id=>{if(!nodes.has(id))nodes.set(id,{value:'',classList:{add(){}},reset(){}});return nodes.get(id)};
 $('splitTitle').value='Bills';$('splitRows').value='Bob 3.3333334\nCarol 3.3333333\nDiana 3.3333333';$('splitFrequency').value='none';
 const requests=[],receipts=[],messages=[];let serial=0;
 const ctx={$,headers:()=>({}),crypto:{randomUUID:()=>`fixture-form-uuid-${++serial}`},msg:(message)=>messages.push(message),fmt:String,showSplitLinks:()=>{},load:async()=>{},
  fetch:async(url,opt)=>{
   assert.equal(url,'/api/splits');const body=JSON.parse(opt.body);requests.push(body);
   if(requests.length===2)return {ok:false,status:429,json:async()=>({error:'Too many requests'})};
   const r=await invoke('splits','Alice',body);assert.equal(r.statusCode,201,JSON.stringify(r.data));receipts.push(r.data);
   if(requests.length===1)throw Error('Connection lost after server committed');
   return {ok:true,status:201,json:async()=>r.data};
  }};
 vm.runInNewContext([line('async function api('),line('function parseSplitRows('),'let splitOperation=null;',line("$('splitForm').onsubmit=")].join('\n'),ctx);
 const submit={};const send=()=>$('splitForm').onsubmit({preventDefault(){},submitter:submit});
 await send();await send();await send();
 assert.equal(requests.length,3);assert.equal(new Set(requests.map(r=>r.operationId)).size,1,'operation ID must survive both failures');
 assert.deepEqual(receipts[1],receipts[0],'retry must return the original persisted receipt');
 assert.equal(Object.keys(db.db).filter(k=>k.startsWith('iiou:iou:')).length,3,'no duplicate private shares');
 assert.ok(messages.some(m=>m.includes('Split created:')));assert.equal(submit.disabled,false);
}));
