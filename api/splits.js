import { randomUUID, createHash } from 'node:crypto';
import { verifyPiUser, apiError } from '../lib/pi.js';
import { rememberUser, claimPendingIous, getUserByUsername, listIousFor, getJson, saveSplitBatch } from '../lib/store.js';
import { same, piUnits, equalShares, isCreator } from '../lib/agreement-access.js';

const fail=(message,status=400)=>Object.assign(new Error(message),{status});
export default async function handler(req,res){
 if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({success:false,error:'Method not allowed'})}
 try{
  const user=await verifyPiUser(req);await rememberUser(user);await claimPendingIous(user);
  const title=String(req.body?.title||'').trim(),dueDate=String(req.body?.dueDate||'').trim()||null;
  const frequency=req.body?.frequency||'none',operationId=String(req.body?.operationId||'');
  const reuseGroupId=String(req.body?.reuseGroupId||'');
  const rows=Array.isArray(req.body?.participants)?req.body.participants:[];
  if(!title||title.length>100)throw fail('Title must be between 1 and 100 characters');
  if(!/^[a-zA-Z0-9_-]{16,80}$/.test(operationId))throw fail('Missing split request identifier');
  if(!['none','weekly','monthly'].includes(frequency))throw fail('Choose a valid repeating interval');
  if(dueDate&&(!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)||Number.isNaN(Date.parse(dueDate))||new Date(dueDate).toISOString().slice(0,10)!==dueDate))throw fail('Invalid due date');
  if(frequency!=='none'&&!dueDate)throw fail('Recurring shares need a first due date');
  if(rows.length<2||rows.length>12)throw fail('A split needs between 2 and 12 participants');
  const seen=new Set(),participants=[];
  const equal=req.body?.equalTotal!==null&&req.body?.equalTotal!==undefined&&req.body?.equalTotal!=='';
  const rounded=equal?equalShares(req.body.equalTotal,rows.length):null;
  for(let n=0;n<rows.length;n++){
   const row=rows[n],username=String(row?.username||'').trim().replace(/^@/,'');const key=username.toLowerCase();
   if(!/^[A-Za-z0-9_-]{3,32}$/.test(username)||same(username,user.username))throw fail('Check every Pi username');
   if(seen.has(key))throw fail('Each participant may appear only once');
   seen.add(key);participants.push({username,amount:equal?rounded[n]:piUnits(row?.amount)/1e7});
  }
  const digest=createHash('sha256').update(JSON.stringify({title,dueDate,frequency,reuseGroupId,participants})).digest('hex');
  const receiptKey='iiou:split-operation:'+user.uid+':'+operationId;
  const prior=await getJson(receiptKey);
  const reply=receipt=>{if(receipt.digest!==digest)throw fail('This request already created a different split; reload before retrying',409);return res.status(201).json(receipt.result)};
  if(prior)return reply(prior);
  if(reuseGroupId){
    const previous=(await listIousFor(user.uid)).filter(i=>isCreator(i,user)&&i.split?.groupId===reuseGroupId&&!i.testMode);
    const members=[...new Set(previous.map(i=>i.counterpartyUsername.toLowerCase()))].sort();
    if(members.length!==seen.size||members.some(m=>!seen.has(m)))throw fail('Select a group you created and keep its invited participants',403);
  }
  const groupId=reuseGroupId||randomUUID(),now=new Date().toISOString();
  const total=participants.reduce((n,p)=>n+Math.round(p.amount*1e7),0)/1e7;
  const ious=await Promise.all(participants.map(async p=>{
   const known=await getUserByUsername(p.username),id=randomUUID(),counterparty=known?.username||p.username;
   return{id,creatorUid:user.uid,creatorUsername:user.username,counterpartyUid:known?.uid||null,counterpartyUsername:counterparty,debtorUsername:counterparty,creditorUsername:user.username,amount:p.amount,note:title,dueDate,status:'proposed',recurrence:{frequency,seriesId:id,cycle:1},installmentPlan:null,split:{groupId,title},reminders:[],reminderConsent:{creator:false,counterparty:false},createdAt:now,updatedAt:now,history:[{type:'created',by:user.username,at:now},{type:'split_share_created',by:user.username,at:now}]}
  }));
  const result={success:true,split:{groupId,title,total,participantCount:ious.length},ious:ious.map(i=>({id:i.id,counterpartyUsername:i.counterpartyUsername,amount:i.amount}))};
  const receipt={digest,result};
  if(!await saveSplitBatch(ious,receiptKey,receipt)){const current=await getJson(receiptKey);if(!current)throw fail('Retry the same request',503);return reply(current)}
  return res.status(201).json(result);
 }catch(error){return apiError(res,error)}
}
