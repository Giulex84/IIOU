import { randomUUID } from 'node:crypto';
import { verifyPiUser, apiError } from '../lib/pi.js';
import { rememberUser, claimPendingIous, getIou, saveIou } from '../lib/store.js';
import { isCreator as own, isCounterparty as invited, isDebtor as debtor, isCreditor as creditor } from '../lib/agreement-access.js';
import { safeRecordMetric } from '../lib/metrics.js';

function sameUsername(a, b) {
  return String(a || '').toLowerCase() === String(b || '').toLowerCase();
}
function nextDueDate(value,frequency){if(!value||!['weekly','monthly'].includes(frequency))return null;const d=new Date(`${value}T00:00:00Z`);if(frequency==='weekly')d.setUTCDate(d.getUTCDate()+7);else{const day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+1);const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(day,last))}return d.toISOString().slice(0,10)}
function generateNextCycle(iou,now){const frequency=iou.recurrence?.frequency;if(!['weekly','monthly'].includes(frequency)||iou.recurrenceGeneratedId)return null;const id=randomUUID();const next={...iou,id,status:'proposed',dispute:null,reminderConsent:{creator:false,counterparty:false},dueDate:nextDueDate(iou.dueDate,frequency),createdAt:now,updatedAt:now,settledAt:null,settlementClaimedAt:null,partialPayments:[],reminders:[],archivedBy:[],recurrence:{frequency,seriesId:iou.recurrence.seriesId||iou.id,cycle:Number(iou.recurrence.cycle||1)+1},history:[{type:'recurring_cycle_created',by:'IIOU',at:now,previousIouId:iou.id}]};delete next.recurrenceGeneratedId;iou.recurrenceGeneratedId=id;return next}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  try {
    const user = await verifyPiUser(req);
    await rememberUser(user);
    await claimPendingIous(user);

    const { id, action } = req.body || {};
    const iou = await getIou(String(id || ''));
    if (!iou) return res.status(404).json({ success: false, error: 'IOU not found' });

    const isCreator = own(iou,user);
    const isCounterparty = invited(iou,user);
    const isDebtor = debtor(iou,user);
    const isCreditor = creditor(iou,user);

    if (!isCreator && !isCounterparty) {
      return res.status(403).json({ success: false, error: 'You do not have access to this IOU' });
    }

    // A lost reply after settlement must return the persisted cycle, not create another.
    if(action==='confirm_paid' && isCreditor && iou.status==='settled') {
      return res.status(200).json({success:true,status:iou.status,updatedAt:iou.updatedAt,
        nextIouId:iou.recurrenceGeneratedId || null,alreadyConfirmed:true});
    }

    let nextStatus = null;
    if (action === 'accept' && isCounterparty && ['proposed','disputed'].includes(iou.status)) nextStatus = 'accepted';
    if (action === 'decline' && isCounterparty && ['proposed','disputed'].includes(iou.status)) nextStatus = 'declined';
    if (action === 'cancel' && isCreator && ['proposed','disputed'].includes(iou.status)) nextStatus = 'cancelled';
    if (action === 'claim_paid' && isDebtor && iou.status === 'accepted' && !(iou.partialPayments||[]).some(p=>p.status==='claimed')) nextStatus = 'payment_claimed';
    if (action === 'confirm_paid' && isCreditor && iou.status === 'payment_claimed') nextStatus = 'settled';
    if (action === 'reject_payment_claim' && isCreditor && iou.status === 'payment_claimed') nextStatus = 'accepted';

    if (!nextStatus) {
      return res.status(409).json({ success: false, error: 'This action is not available for the current IOU state' });
    }

    const now = new Date().toISOString();
    iou.status = nextStatus;
    iou.updatedAt = now;
    if (nextStatus === 'payment_claimed') iou.settlementClaimedAt = now;
    if (nextStatus === 'settled') iou.settledAt = now;
    if (action === 'reject_payment_claim') iou.settlementClaimedAt = null;
    iou.history = Array.isArray(iou.history) ? iou.history : [];
    iou.history.push({ type: action, by: user.username, at: now });
    if (['accepted','declined','cancelled'].includes(nextStatus)) iou.dispute=null;

    const recurring=nextStatus==='settled'?generateNextCycle(iou,now):null;
    await saveIou(iou,recurring);
    await safeRecordMetric(user.uid, nextStatus === 'settled' ? 'iou_settled' : 'iou_action', `${iou.id}:${action}`);
    if(recurring)await safeRecordMetric(user.uid,'recurring_cycle_generated',recurring.id);
    return res.status(200).json({ success: true, status: iou.status, updatedAt: iou.updatedAt, nextIouId: recurring?.id || null });
  } catch (error) {
    return apiError(res, error);
  }
}
