const cents=v=>v===null||v===undefined||(typeof v!=='number'&&typeof v!=='string')||String(v).trim()===''?null:Number.isFinite(Number(v))&&Number(v)>=0&&Number.isSafeInteger(Math.round(Number(v)*100))?Math.round(Number(v)*100):null;
const sum=a=>a.reduce((s,v)=>s+(v??0),0);
const dated=d=>!!d&&Number.isFinite(Date.parse(d));
const within=(d,from)=>dated(d)&&(!from||new Date(d)>=from);
const paidDate=o=>{const rows=Array.isArray(o.ice_payments)?o.ice_payments:[o.ice_payments].filter(Boolean);return rows.find(p=>p.state==='paid'&&dated(p.paid_at))?.paid_at||null};
export function deriveFinance(orders,fiados,products,from,finance={}){
 const valid=orders.filter(o=>o.status!=='Cancelado'&&o.payment_state==='paid'&&within(o.createdAt,from));
 const fiadoSales=fiados.filter(f=>within(f.createdAt,from));
 const revenue=sum(valid.map(o=>cents(o.total)))+sum(fiadoSales.map(f=>cents(f.amount)));
 const paid=orders.filter(o=>o.payment_state==='paid');
 const receivedOnline=sum(paid.filter(o=>o.status!=='Cancelado'&&within(paidDate(o),from)).map(o=>cents(o.total)));
 const undatedOnline=sum(paid.filter(o=>o.status!=='Cancelado'&&!dated(paidDate(o))).map(o=>cents(o.total)));
 const cancelledPaid=sum(paid.filter(o=>o.status==='Cancelado').map(o=>cents(o.total)));
 let receivedFiado=0,undatedFiado=0,debt=0,activeFiados=[];
 for(const f of fiados){
  const principal=cents(f.amount),paidTotal=cents(f.paid??0);
  if(principal===null||paidTotal===null)continue;
  const balance=Math.max(0,principal-paidTotal);
  if(balance){debt+=balance;activeFiados.push(f)}
  const seen=new Set();let remaining=paidTotal;
  for(const r of (Array.isArray(f.receipts)?f.receipts:[])){
   const value=cents(r.amount);
   if(!r.id||seen.has(r.id)||value===null||!dated(r.receivedAt))continue;
   seen.add(r.id);
   const attributed=Math.min(value,remaining);remaining-=attributed;
   if(within(r.receivedAt,from))receivedFiado+=attributed;
  }
  undatedFiado+=remaining;
 }
 const costs=[],actualCosts=[],fees=[],deliveryCosts=[];let estimatedCount=0;
 for(const o of valid){
  const f=finance[o.id]||{},actual=cents(f.cost_override??f.cost_snapshot);actualCosts.push(actual);
  if(actual!==null)costs.push(actual);else {
   estimatedCount++;const entries=Object.entries(o.items||{});if(!entries.length)costs.push(null);
   for(const [id,q] of entries){const cost=cents(products.find(p=>String(p.id)===String(id))?.cost),quantity=Number(q);costs.push(cost===null||!Number.isSafeInteger(quantity)||quantity<1?null:cost*quantity)}
  }
  fees.push(cents(f.provider_fee));deliveryCosts.push(o.fulfillment==='pickup'?0:cents(f.delivery_cost));
 }
 for(const f of fiadoSales)costs.push(cents(f.cost));
 const salesValuesKnown=valid.every(o=>cents(o.total)!==null)&&fiadoSales.every(f=>cents(f.amount)!==null);
 const costKnown=costs.every(v=>v!==null),productionCost=sum(costs),profit=costKnown&&salesValuesKnown?revenue-productionCost:null;
 const netKnown=valid.length>0&&valid.every(o=>cents(o.total)!==null)&&actualCosts.every(v=>v!==null)&&fees.every(v=>v!==null)&&deliveryCosts.every(v=>v!==null);
 const netOnline=netKnown?sum(valid.map(o=>cents(o.total)))-sum(actualCosts)-sum(fees)-sum(deliveryCosts):null;
 const discounts=sum(valid.map(o=>cents(o.discount))),merchandise=sum(valid.map(o=>cents(o.subtotal))),quotedFreight=sum(valid.map(o=>Math.max(0,(cents(o.total)??0)-(cents(o.subtotal)??0)+(cents(o.discount)??0))));
 return {valid,fiadoSales,activeFiados,debt:debt/100,revenue:revenue/100,receivedOnline:receivedOnline/100,receivedFiado:receivedFiado/100,undatedOnline:undatedOnline/100,undatedFiado:undatedFiado/100,cancelledPaid:cancelledPaid/100,costKnown,productionCost:productionCost/100,profit:profit===null?null:profit/100,netOnline:netOnline===null?null:netOnline/100,fees:sum(fees)/100,deliveryCosts:sum(deliveryCosts)/100,feeMissing:fees.filter(x=>x===null).length,deliveryMissing:deliveryCosts.filter(x=>x===null).length,estimatedCount,discounts:discounts/100,merchandise:merchandise/100,quotedFreight:quotedFreight/100};
}
