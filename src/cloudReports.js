// Only the authorized operational fields are exported. Never serialize a session or token.
export const orderSelect='id,created_at,items,lines,customer,note,fulfillment,payment,subtotal,total,discount,coupon_code,coupon_gift,status,ice_payments(state,capture_method,paid_at)';
const pick=(source,keys)=>Object.fromEntries(keys.filter(k=>source?.[k]!==undefined).map(k=>[k,source[k]]));
const array=v=>Array.isArray(v)?v:[];
const validMoney=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))?Number(v):null;
const safeOrder=o=>{
 const payments=Array.isArray(o.ice_payments)?o.ice_payments:[o.ice_payments].filter(Boolean);
 return {...pick(o,['id','created_at','note','fulfillment','payment','subtotal','total','discount','coupon_code','coupon_gift','status']),
  customer:pick(o.customer,['name','phone','cep','quadra','street','house','complement','reference']),
  lines:array(o.lines).map(l=>pick(l,['id','name','price','quantity'])),
  items:Object.fromEntries(Object.entries(o.items||{}).filter(([id,q])=>/^\d+$/.test(id)&&Number.isFinite(Number(q)))),
  ice_payments:payments.map(p=>pick(p,['state','capture_method','paid_at'])),
  createdAt:o.created_at,payment_state:payments[0]?.state||'pending'};
};
export async function readCloudSnapshot(db,token){
 if(!token||await db.request('/rest/v1/rpc/ice_is_staff',{token,method:'POST',body:{}})!==true)throw Error('Acesso à gestão não autorizado.');
 const capturedAt=new Date().toISOString();
 const [catalog,management,finance,shipping,operations,stock,coupons]=await Promise.all([
  db.catalog(),db.privateState(token),db.financeRecords(token),db.shippingSettings(),db.operations(),db.stockAdmin(token),db.adminCoupons(token)
 ]);
 const orders=[],seen=new Set();
 // Stable order and capture cutoff. Continue after short pages (server limits may vary).
 for(let page=0;page<500;page++){
  const list=await db.request('/rest/v1/ice_orders?select='+orderSelect+'&created_at=lte.'+encodeURIComponent(capturedAt)+'&order=created_at.desc,id.desc&limit=500&offset='+orders.length,{token});
  if(!Array.isArray(list))throw Error('Resposta inesperada ao consultar pedidos.');
  if(!list.length)break;
  if(page===499)throw Error('Volume alto demais para uma exportação única. Solicite relatório por período.');
  for(const o of list){if(!o.id||seen.has(o.id))throw Error('Os pedidos mudaram durante a consulta. Atualize e tente novamente.');seen.add(o.id);orders.push(safeOrder(o))}
 }
 const products=array(catalog.products).map(p=>({...pick(p,['id','name','desc','price','category','emoji','image','image_key','color','tag','available','combo','combo_qty','combo_count','combo_size','combo_quantity','kind','type']),cost:management.costs?.[String(p.id)]??p.cost??null}));
 const fiados=array(management.fiados).map(f=>({...pick(f,['id','name','phone','description','amount','cost','paid','status','createdAt','dueDate','note']),receipts:array(f.receipts).map(r=>pick(r,['id','amount','receivedAt']))}));
 const financeRows=Object.fromEntries(orders.map(o=>[o.id,pick(finance?.[o.id],['cost_override','cost_snapshot','provider_fee','delivery_cost'])]));
 if(await db.request('/rest/v1/rpc/ice_is_staff',{token,method:'POST',body:{}})!==true)throw Error('Acesso revogado. Entre novamente.');
 return {schemaVersion:1,capturedAt,products,orders,fiados,finance:financeRows,settings:{catalog:pick(catalog,['id','is_open','version']),shipping:pick(shipping,['id','enabled','free_above','rules','version']),operations:pick(operations,['id','schedule_enabled','hours','estimate_min','estimate_max','version']),stock:Object.fromEntries(Object.entries(stock||{}).map(([id,row])=>[id,pick(row,['tracked','available','reserved','version'])])),coupons:array(coupons).map(c=>pick(c,['coupon_code','discount_type','value','gift_description','enabled','min_subtotal','start_date','end_date','first_purchase','once_per_customer','show_on_store','usage_limit','version']))}};
}
export function csvCell(value){
 if(value===null||value===undefined)return '""';
 let raw=typeof value==='number'?(Number.isFinite(value)?String(value).replace('.',','):''):String(value);
 if(typeof value!=='number'&&(/^[\s\uFEFF]*[=+\-@]/u.test(raw)||/^[\t\r\n]/.test(raw)))raw="'"+raw;
 return '"'+raw.replace(/"/g,'""')+'"';
}
export function csv(rows){return '\uFEFF'+rows.map(row=>row.map(csvCell).join(';')).join('\r\n')+'\r\n'}
export function reportRows(snapshot,kind){
 const {orders,products,fiados,finance,settings}=snapshot;
 if(kind==='orders')return [['Pedido','Data de criação','Status','Pagamento','Situação pagamento','Data pagamento','Cliente','Entrega/Retirada','Subtotal (R$)','Desconto (R$)','Total (R$)','Custo registrado (R$)','Taxa registrada (R$)','Entrega registrada (R$)'],...orders.map(o=>{
  const f=finance[o.id]||{};return [o.id,o.created_at,o.status,o.payment,o.payment_state,o.ice_payments.find(p=>p.state==='paid')?.paid_at,o.customer.name,o.fulfillment==='pickup'?'Retirada':'Entrega',validMoney(o.subtotal),validMoney(o.discount),validMoney(o.total),validMoney(f.cost_override??f.cost_snapshot),validMoney(f.provider_fee),o.fulfillment==='pickup'?0:validMoney(f.delivery_cost)]
 })];
 if(kind==='fiados')return [['Registro','Cliente','Descrição','Criação','Vencimento','Status','Valor (R$)','Recebido (R$)','Saldo (R$)','Custo (R$)'],...fiados.map(f=>[f.id,f.name,f.description,f.createdAt,f.dueDate,f.status,validMoney(f.amount),validMoney(f.paid),validMoney(f.amount)===null||validMoney(f.paid)===null?null:Math.max(0,Math.round((Number(f.amount)-Number(f.paid))*100)/100),validMoney(f.cost)])];
 if(kind==='products')return [['ID','Sabor','Categoria','Preço (R$)','Custo (R$)','Disponibilidade'],...products.map(p=>[p.id,p.name,p.category,validMoney(p.price),validMoney(p.cost),p.available===false?'Inativo':'Ativo'])];
 throw Error('Relatório desconhecido.');
}
