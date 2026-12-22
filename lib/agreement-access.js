export const same=(a,b)=>String(a||'').toLowerCase()===String(b||'').toLowerCase();
export const isCreator=(i,u)=>Boolean(u.uid)&&i.creatorUid===u.uid;
export const isCounterparty=(i,u)=>Boolean(u.uid)&&i.counterpartyUid===u.uid;
export const participant=(i,u)=>isCreator(i,u)||isCounterparty(i,u);
export const isDebtor=(i,u)=>participant(i,u)&&(isCreator(i,u)?same(i.creatorUsername,i.debtorUsername):same(i.counterpartyUsername,i.debtorUsername));
export const isCreditor=(i,u)=>participant(i,u)&&!isDebtor(i,u);
export const reminderAgreed=i=>Boolean(i.creatorUid&&i.counterpartyUid&&i.reminderConsent?.creator===true&&i.reminderConsent?.counterparty===true);
export const publicSplit=(i,u)=>!i.split?null:isCreator(i,u)?{groupId:i.split.groupId,title:i.split.title}:{title:i.split.title};
export const privateHistory=(i,u)=>(Array.isArray(i.history)?i.history:[]).map(e=>{
 const {total,participantCount,groupId,...rest}=e;
 return rest;
});
export const piUnits=value=>{
 const str=String(value??'').trim();
 if(!/^\d{1,6}(?:\.\d{1,7})?$/.test(str))throw Object.assign(new Error('Enter an amount with at most seven decimal places'),{status:400});
 const [whole,fraction='']=str.split('.');
 const units=Number(whole)*1e7+Number(fraction.padEnd(7,'0'));
 if(!Number.isSafeInteger(units)||units<=0||units>100000*1e7)throw Object.assign(new Error('Enter a valid Pi amount'),{status:400});
 return units;
};
export function equalShares(total, count){
 const units=piUnits(total);
 if(!Number.isInteger(count)||count<2||count>12||units<count)throw Object.assign(new Error('The total must allow a positive share for every participant'),{status:400});
 const base=Math.floor(units/count),remainder=units%count;
 return Array.from({length:count},(_,i)=>(base+(i<remainder?1:0))/1e7);
}
