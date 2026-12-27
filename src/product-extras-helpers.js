// Pure helpers used by the public storefront; prices and eligibility remain server-validated.
export const money = n => Number(n).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
export function progressFor(order={}){
  const pickup=order.fulfillment==='pickup';
  const steps=['Pedido recebido','Em preparação',pickup?'Pronto para retirada':'Saiu para entrega','Entregue'];
  if(order.status==='Cancelado')return {kind:'cancelled',steps,index:-1};
  const index=steps.indexOf(order.status);
  if(index<0)return {kind:'unknown',steps,index:-1};
  // Do not imply fulfillment progression when the payment record is inconsistent.
  if(order.payment_state!=='paid')return {kind:'pending',steps,index:-1};
  return {kind:'progress',steps,index};
}
export function suggestProducts(products=[],cart={},sold=()=>false,limit=()=>50){
  return products.filter(p=>p&&p.category!=='Combos'&&p.available!==false&&!sold(p)&&Number.isFinite(Number(p.price))&&p.price!==null&&String(p.price).trim()!==''&&Number(p.price)>=0&&(Number(cart[p.id])||0)<Number(limit(p.id))&&!(Number(cart[p.id])>0)).slice(0,3);
}
export function offerText(o={}){
  const value=Number(o.value);
  if(o.type==='PERCENT'&&Number.isFinite(value)&&value>0&&value<=100)return value+'% de desconto';
  if(o.type==='FIXED'&&Number.isFinite(value)&&value>0)return money(value)+' de desconto';
  if(o.type==='FREIGHT'&&Number.isFinite(value)&&value>=0)return value>0?'Até '+money(value)+' no frete':'Frete grátis';
  if(o.type==='GIFT'&&typeof o.gift==='string'&&o.gift.trim())return 'Brinde: '+o.gift.trim();
  return 'Consulte as condições da promoção';
}
export function infoText(v){
  return typeof v==='string'?v.trim():Array.isArray(v)?v.filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim()).join(', '):'';
}
