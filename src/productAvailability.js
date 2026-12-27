// Dates for seasonal preorders are evaluated in Palmas time, including all of the deadline day.
export function palmasDate(now=new Date()){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Araguaina',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const p=k=>parts.find(x=>x.type===k).value;
  return p('year')+'-'+p('month')+'-'+p('day');
}
export function orderExpired(product,now=new Date()){
  return !!product.order_until&&(!/^\d{4}-\d{2}-\d{2}$/.test(product.order_until)||product.order_until<palmasDate(now));
}
export function isGeladinhoComboItem(product){return !['Combos','Sobremesas'].includes(product.category)}
