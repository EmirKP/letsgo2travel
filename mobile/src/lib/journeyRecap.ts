import type { TripCollaborationWorkspace } from './tripCollaboration';

export function recapDistance(meters:number,locale:string) {
  if(!Number.isFinite(meters)||meters<=0)return '';
  const km=meters>=1000;
  return (km?meters/1000:meters).toLocaleString(locale,{maximumFractionDigits:km?2:0})+(km?' km':' m');
}

// A shared bill can include other travellers and a payer can advance money for
// others. Count only this traveller's share, in each currency, over this trip.
export function personalExpenses(data:TripCollaborationWorkspace,tripId:string,ownerId:string){
  if(!ownerId||!tripId||data.trip.id!==tripId||!data.members.some(member=>member.userId===ownerId))
    throw Error('trip-mismatch');
  const totals=new Map<string,number>();
  for(const expense of data.expenses){
    const entries=expense.shares.filter(share=>share.userId===ownerId);
    if(!entries.length)continue;
    const cents=Math.round(entries[0].amount*100);
    if(entries.length!==1||!Number.isSafeInteger(cents)||cents<0||!/^[A-Z]{3}$/.test(expense.currency))
      throw Error('invalid-expense');
    totals.set(expense.currency,(totals.get(expense.currency)??0)+cents);
  }
  return [...totals].map(([currency,cents])=>({currency,amount:cents/100}));
}
