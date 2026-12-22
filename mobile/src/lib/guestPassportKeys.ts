// Account stamps and private challenges are never mixed with the guest book.
export const visitKey=(owner?:string|null)=>'l2t:visit-seals:v1:'+(owner?'u:'+encodeURIComponent(owner):'guest');
export const wondersKey=(owner?:string|null)=>'l2t:wonders:v1:'+(owner?'u:'+encodeURIComponent(owner):'guest');
export const milestonesKey=(owner?:string|null)=>'l2t:milestones:v1:'+(owner?'u:'+encodeURIComponent(owner):'guest');
export const countryGroupsKey=(owner?:string|null)=>'l2t:country-groups:v1:'+(owner?'u:'+encodeURIComponent(owner):'guest');
export const pastVisitsKey=(owner?:string|null)=>'l2t:past-visits:v1:'+(owner?'u:'+encodeURIComponent(owner):'guest');
export const prepLinksKey=(owner:string)=>'l2t:prep-links:v1:u:'+encodeURIComponent(owner);

export function clearDevicePassport(owner:string):boolean {
  if(!owner)return false;
  let cleared=true;
  for(const key of [visitKey(owner),wondersKey(owner),milestonesKey(owner),countryGroupsKey(owner),pastVisitsKey(owner),prepLinksKey(owner)]) {
    try{localStorage.removeItem(key)}catch{cleared=false}
  }
  return cleared;
}
