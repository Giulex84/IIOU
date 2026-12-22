import { randomUUID } from 'node:crypto';
import { verifyPiUser, apiError } from '../lib/pi.js';
import { rememberUser, claimPendingIous, getIou, saveIou } from '../lib/store.js';
import { participant, isCreator, isCounterparty, isDebtor as debtor, isCreditor as creditor, reminderAgreed, publicSplit, privateHistory } from '../lib/agreement-access.js';
import { safeRecordMetric } from '../lib/metrics.js';

const same = (a,b) => String(a||'').toLowerCase() === String(b||'').toLowerCase();
const terminal = status => ['settled','declined','cancelled','closed_by_agreement'].includes(status);

function view(iou, user) {
  const isDebtor = debtor(iou,user);
  const isCreditor = creditor(iou,user);
  const confirmedPartials = (iou.partialPayments || []).filter(p => p.status === 'confirmed');
  const paidAmount = Math.round(confirmedPartials.reduce((s,p)=>s+Number(p.amount||0),0)*1e7)/1e7;
  const remainingAmount = iou.status === 'settled'
    ? 0
    : Math.max(0, Math.round((Number(iou.amount)-paidAmount)*1e7)/1e7);
  const effectivePaidAmount = iou.status === 'settled' ? Number(iou.amount) : paidAmount;
  const pendingPartial = (iou.partialPayments || []).find(p => p.status === 'claimed') || null;
  const closeRequest=iou.closeRequest||null;
  const requestedByMe=closeRequest&&same(closeRequest.requestedBy,user.username);
  return {
    id:iou.id, amount:iou.amount, note:iou.note, dueDate:iou.dueDate, status:iou.status,
    debtorUsername:iou.debtorUsername, creditorUsername:iou.creditorUsername,
    creatorUsername:iou.creatorUsername, counterpartyUsername:iou.counterpartyUsername,
    createdAt:iou.createdAt, updatedAt:iou.updatedAt, settledAt:iou.settledAt || null,
    settlementClaimedAt:iou.settlementClaimedAt || null,
    closedAt:iou.closedAt||null, closeRequest,
    role:isDebtor?'debtor':'creditor', history:privateHistory(iou,user),
    partialPayments:iou.partialPayments || [], paidAmount, effectivePaidAmount, remainingAmount,
    recurrence:iou.recurrence||{frequency:'none'}, installmentPlan:iou.installmentPlan||null, split:publicSplit(iou,user), dispute:iou.dispute||null, reminderConsent:{mine:iou.reminderConsent?.[isCreator(iou,user)?'creator':'counterparty']===true, agreed:reminderAgreed(iou)},
    reminderCount:Array.isArray(iou.reminders)?iou.reminders.length:0,
    lastReminderAt:iou.reminders?.at(-1)?.at||null,
    archived:Boolean((iou.archivedBy || []).includes(user.uid)),
    permissions:{
      canAddNote:!terminal(iou.status),
      canConsent:Boolean(iou.counterpartyUid)&&!terminal(iou.status)&&(iou.status==='accepted'||iou.reminderConsent?.[isCreator(iou,user)?'creator':'counterparty']===true),
      canDispute:isCounterparty(iou,user)&&iou.status==='proposed',
      canRemind:iou.status==='accepted'&&reminderAgreed(iou)&&!([...(iou.reminders||[])].reverse().find(r=>same(r.by,user.username))&&Date.now()-new Date([...(iou.reminders||[])].reverse().find(r=>same(r.by,user.username)).at).getTime()<259200000),
      canClaimPartial:isDebtor && iou.status === 'accepted' && remainingAmount > 0 && !pendingPartial,
      canReviewPartial:isCreditor && iou.status === 'accepted' && Boolean(pendingPartial),
      canRequestClose:iou.status==='accepted'&&!pendingPartial,
      canReviewClose:iou.status==='closure_requested'&&!requestedByMe,
      canCancelClose:iou.status==='closure_requested'&&requestedByMe,
      canArchive:terminal(iou.status)
    }
  };
}

export default async function handler(req,res){
  try{
    const user = await verifyPiUser(req);
    await rememberUser(user); await claimPendingIous(user);
    const id = String(req.method === 'GET' ? req.query?.id : req.body?.id || '');
    const iou = await getIou(id);
    if(!iou) return res.status(404).json({success:false,error:'IOU not found'});
    if(!participant(iou,user)) return res.status(403).json({success:false,error:'You do not have access to this IOU'});

    if(req.method === 'GET') return res.status(200).json({success:true,iou:view(iou,user)});
    if(req.method !== 'POST') { res.setHeader('Allow','GET, POST'); return res.status(405).json({success:false,error:'Method not allowed'}); }

    const action = String(req.body?.action || '');
    const now = new Date().toISOString();
    iou.history = Array.isArray(iou.history) ? iou.history : [];
    iou.partialPayments = Array.isArray(iou.partialPayments) ? iou.partialPayments : [];
    iou.reminders = Array.isArray(iou.reminders) ? iou.reminders : [];

    if(action === 'add_note'){
      if(terminal(iou.status)) return res.status(409).json({success:false,error:'Closed IOUs cannot receive new activity notes'});
      const text = String(req.body?.text || '').trim();
      if(!text || text.length > 240) return res.status(400).json({success:false,error:'Note must be between 1 and 240 characters'});
      iou.history.push({type:'note',by:user.username,text,at:now});
    } else if(action === 'dispute_share'){
      if(!isCounterparty(iou,user)||iou.status!=='proposed'||!iou.split)return res.status(409).json({success:false,error:'This share cannot be disputed'});
      const text=String(req.body?.text||'').trim();
      if(!text||text.length>160)return res.status(400).json({success:false,error:'Explain the disputed share in up to 160 characters'});
      iou.status='disputed';iou.dispute={by:user.username,text,at:now};
      iou.history.push({type:'share_disputed',by:user.username,text,at:now});
    } else if(action === 'set_reminder_consent'){
      if(terminal(iou.status)||typeof req.body?.enabled!=='boolean'||!iou.counterpartyUid||(req.body.enabled&&iou.status!=='accepted'))return res.status(409).json({success:false,error:'Reminder consent is only available on accepted agreements'});
      iou.reminderConsent={creator:iou.reminderConsent?.creator===true,counterparty:iou.reminderConsent?.counterparty===true};
      iou.reminderConsent[isCreator(iou,user)?'creator':'counterparty']=req.body.enabled;
      iou.history.push({type:req.body.enabled?'reminder_consent_given':'reminder_consent_withdrawn',by:user.username,at:now});
    } else if(action === 'send_reminder'){
      if(iou.status!=='accepted'||!reminderAgreed(iou))return res.status(409).json({success:false,error:'Both participants must agree before sending reminders'});
      if(terminal(iou.status)) return res.status(409).json({success:false,error:'Closed IOUs do not need reminders'});
      const previous=[...iou.reminders].reverse().find(r=>same(r.by,user.username));
      if(previous&&Date.now()-new Date(previous.at).getTime()<259200000)return res.status(429).json({success:false,error:'A reminder can be sent once every 72 hours'});
      const to=debtor(iou,user)?iou.creditorUsername:iou.debtorUsername;
      iou.reminders.push({by:user.username,to,at:now});
      iou.history.push({type:'reminder_sent',by:user.username,to,at:now});
      await safeRecordMetric(user.uid,'reminder_sent',`${iou.id}:${now.slice(0,10)}`);
    } else if(action === 'claim_partial'){
      if(!debtor(iou,user) || iou.status !== 'accepted') return res.status(409).json({success:false,error:'Partial payment claim is not available'});
      if(iou.partialPayments.some(p=>p.status==='claimed')) return res.status(409).json({success:false,error:'A partial payment is already awaiting confirmation'});
      const confirmed = iou.partialPayments.filter(p=>p.status==='confirmed').reduce((s,p)=>s+Number(p.amount||0),0);
      const remaining = Math.max(0, Number(iou.amount)-confirmed);
      const amount = Math.round(Number(req.body?.amount)*1e7)/1e7;
      if(!Number.isFinite(amount) || amount <= 0 || amount >= remaining) return res.status(400).json({success:false,error:'Partial amount must be greater than 0 and less than the remaining balance'});
      const payment = {id:randomUUID(),amount,status:'claimed',claimedBy:user.username,claimedAt:now};
      iou.partialPayments.push(payment);
      iou.history.push({type:'partial_claimed',by:user.username,amount,paymentId:payment.id,at:now});
    } else if(action === 'confirm_partial' || action === 'reject_partial'){
      if(!creditor(iou,user) || iou.status !== 'accepted') return res.status(409).json({success:false,error:'Partial payment review is not available'});
      const payment = iou.partialPayments.find(p=>p.status==='claimed' && (!req.body?.paymentId || p.id===req.body.paymentId));
      if(!payment) return res.status(404).json({success:false,error:'No pending partial payment found'});
      if(action === 'confirm_partial'){
        payment.status='confirmed'; payment.confirmedBy=user.username; payment.confirmedAt=now;
        iou.history.push({type:'partial_confirmed',by:user.username,amount:payment.amount,paymentId:payment.id,at:now});
        await safeRecordMetric(user.uid,'partial_confirmed',payment.id);
      } else {
        payment.status='rejected'; payment.rejectedBy=user.username; payment.rejectedAt=now;
        iou.history.push({type:'partial_rejected',by:user.username,amount:payment.amount,paymentId:payment.id,at:now});
      }
    } else if(action==='request_close'){
      if(iou.status==='closure_requested'&&same(iou.closeRequest?.requestedBy,user.username))return res.status(200).json({success:true,iou:view(iou,user)});
      if(iou.status!=='accepted'||iou.partialPayments.some(p=>p.status==='claimed'))return res.status(409).json({success:false,error:'This agreement cannot be closed while another confirmation is pending'});
      const reason=String(req.body?.reason||'other');
      if(!['created_by_mistake','duplicate','agreement_cancelled','other'].includes(reason))return res.status(400).json({success:false,error:'Choose a valid closure reason'});
      const text=String(req.body?.text||'').trim();if(text.length>160)return res.status(400).json({success:false,error:'Closure note is too long'});
      iou.closeRequest={requestedBy:user.username,reason,text,requestedAt:now};iou.status='closure_requested';
      iou.history.push({type:'close_requested',by:user.username,reason,text,at:now});await safeRecordMetric(user.uid,'closure_requested',iou.id);
    } else if(action==='confirm_close'||action==='reject_close'||action==='cancel_close'){
      if(iou.status!=='closure_requested'||!iou.closeRequest)return res.status(409).json({success:false,error:'There is no closure request to review'});
      const mine=same(iou.closeRequest.requestedBy,user.username);
      if(action==='cancel_close'&&!mine)return res.status(403).json({success:false,error:'Only the requester can cancel this request'});
      if(action!=='cancel_close'&&mine)return res.status(403).json({success:false,error:'The other participant must review this request'});
      if(action==='confirm_close'){iou.status='closed_by_agreement';iou.closedAt=now;iou.closedReason=iou.closeRequest.reason;iou.history.push({type:'close_confirmed',by:user.username,at:now});await safeRecordMetric(user.uid,'closed_by_agreement',iou.id)}
      else{iou.status='accepted';iou.history.push({type:action==='reject_close'?'close_rejected':'close_cancelled',by:user.username,at:now})}
      iou.closeRequest=null;
    } else if(action === 'archive' || action === 'unarchive'){
      if(!terminal(iou.status)) return res.status(409).json({success:false,error:'Only closed IOUs can be archived'});
      iou.archivedBy = Array.isArray(iou.archivedBy) ? iou.archivedBy : [];
      if(action === 'archive' && !iou.archivedBy.includes(user.uid)) iou.archivedBy.push(user.uid);
      if(action === 'unarchive') iou.archivedBy = iou.archivedBy.filter(uid=>uid!==user.uid);
    } else {
      return res.status(400).json({success:false,error:'Unknown action'});
    }

    iou.updatedAt = now;
    await saveIou(iou);
    return res.status(200).json({success:true,iou:view(iou,user)});
  }catch(error){ return apiError(res,error); }
}
