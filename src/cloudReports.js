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
 const production=await Promise.all([
  fetchPages(db,'/rest/v1/ice_ingredients?select=id,name,unit,quantity,unit_cost,minimum,version,created_at&order=id.asc',token),
  fetchPages(db,'/rest/v1/ice_production_batches?select=id,lot,product_id,product_name,made_on,expires_on,units,additional_cost,notes,created_at&order=id.asc',token),
  fetchPages(db,'/rest/v1/ice_production_usage?select=batch_id,ingredient_id,ingredient_name,unit,quantity,unit_cost&order=batch_id.asc,ingredient_id.asc',token,r=>r.batch_id&&r.ingredient_id?r.batch_id+':'+r.ingredient_id:null)
 ]).then(([ingredients,batches,usage])=>({available:true,ingredients,batches,usage})).catch(()=>({available:false,ingredients:[],batches:[],usage:[]}));
 const expenseResult=await Promise.all([fetchExpenses(db,token),fetchPages(db,'/rest/v1/ice_expense_audit?select='+auditFields+'&order=id.asc',token)]).then(([records,audit])=>({available:true,records,audit})).catch(()=>({available:false,records:[],audit:[]}));
 const orders=[],seen=new Set();
 // Stable order and capture cutoff. Continue after short pages (server limits may vary).
 for(let page=0;page<500;page++){
  const list=await db.request('/rest/v1/ice_orders?select='+orderSelect+'&created_at=lte.'+encodeURIComponent(capturedAt)+'&order=created_at.desc,id.desc&limit=500&offset='+orders.length,{token});
  if(!Array.isArray(list))throw Error('Resposta inesperada ao consultar pedidos.');
  if(!list.length)break;
  if(page===499)throw Error('Volume alto demais para uma exportação única. Solicite relatório por período.');
  for(const o of list){if(!o.id||seen.has(o.id))throw Error('Os pedidos mudaram durante a consulta. Atualize e tente novamente.');seen.add(o.id);orders.push(safeOrder(o))}
 }
 const products=array(catalog.products).map(p=>({...pick(p,['id','name','desc','ingredients','allergens','order_until','preorder','price','category','emoji','image','image_key','color','tag','available','combo','combo_qty','combo_count','combo_size','combo_quantity','kind','type']),cost:management.costs?.[String(p.id)]??p.cost??null}));
 const fiados=array(management.fiados).map(f=>({...pick(f,['id','name','phone','description','amount','cost','paid','status','createdAt','dueDate','note']),receipts:array(f.receipts).map(r=>pick(r,['id','amount','receivedAt']))}));
 const financeRows=Object.fromEntries(orders.map(o=>[o.id,pick(finance?.[o.id],['cost_override','cost_snapshot','provider_fee','delivery_cost'])]));
 if(await db.request('/rest/v1/rpc/ice_is_staff',{token,method:'POST',body:{}})!==true)throw Error('Acesso revogado. Entre novamente.');
 return {schemaVersion:1,capturedAt,products,orders,fiados,production,expenses:expenseResult,finance:financeRows,settings:{catalog:pick(catalog,['id','is_open','version']),shipping:pick(shipping,['id','enabled','free_above','rules','version']),operations:pick(operations,['id','schedule_enabled','hours','estimate_min','estimate_max','version']),stock:Object.fromEntries(Object.entries(stock||{}).map(([id,row])=>[id,pick(row,['tracked','available','reserved','version'])])),coupons:array(coupons).map(c=>pick(c,['coupon_code','discount_type','value','gift_description','enabled','min_subtotal','start_date','end_date','first_purchase','once_per_customer','show_on_store','usage_limit','version']))}};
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
 if(kind==='ingredients'){if(!snapshot.production?.available)throw Error('Produção indisponível.');return [['ID','Ingrediente','Unidade','Quantidade','Custo unitário (R$)','Estoque mínimo'],...snapshot.production.ingredients.map(i=>[i.id,i.name,i.unit,validMoney(i.quantity),validMoney(i.unit_cost),validMoney(i.minimum)])]}
 if(kind==='batches'){if(!snapshot.production?.available)throw Error('Produção indisponível.');return [['ID','Lote','Sabor','Fabricação','Validade','Unidades','Custo adicional (R$)','Observação','Insumos'],...snapshot.production.batches.map(b=>[b.id,b.lot,b.product_name,b.made_on,b.expires_on,b.units,validMoney(b.additional_cost),b.notes,snapshot.production.usage.filter(u=>u.batch_id===b.id).map(u=>u.ingredient_name+': '+u.quantity+' '+u.unit+' (R$ '+u.unit_cost+'/unidade)').join(', ')])]}
 if(kind==='expenses'){if(!snapshot.expenses?.available)throw Error('Despesas indisponíveis.');return [['ID','Data','Categoria','Descrição','Valor (R$)','Anulada','Motivo','Criada em','Editada em','Anulada em'],...snapshot.expenses.records.map(e=>[e.id,e.expense_date,e.category,e.description,validMoney(e.amount),e.voided?'Sim':'Não',e.void_reason,e.created_at,e.updated_at,e.voided_at])]}
 if(kind==='products')return [['ID','Sabor','Categoria','Preço (R$)','Custo (R$)','Disponibilidade'],...products.map(p=>[p.id,p.name,p.category,validMoney(p.price),validMoney(p.cost),p.available===false?'Inativo':'Ativo'])];
 throw Error('Relatório desconhecido.');
}

export const expenseCategories=['Ingredientes e embalagens','Energia e água','Equipamentos e manutenção','Marketing','Aluguel','Transporte administrativo','Outras despesas'];
const expenseFields='id,expense_date,category,description,amount,created_at,created_by,updated_at,updated_by,version,voided,void_reason,voided_at,voided_by';
const auditFields='id,expense_id,action,actor_id,happened_at,previous_value,new_value';
async function fetchPages(db,path,token,key=r=>r.id){
 const items=[],seen=new Set();
 for(let i=0;i<500;i++){
  const rows=await db.request(path+'&limit=500&offset='+items.length,{token});
  if(!Array.isArray(rows))throw Error('Resposta inesperada ao consultar despesas.');
  if(!rows.length)return items;
  for(const r of rows){const k=key(r);if(!k||seen.has(k))throw Error('Dados mudaram durante a consulta. Atualize novamente.');seen.add(k);items.push(r)}
 }
 throw Error('Volume elevado: solicite exportação por período.');
}
export async function fetchExpenses(db,token){
 if(!token||await db.request('/rest/v1/rpc/ice_is_staff',{token,method:'POST',body:{}})!==true)throw Error('Acesso à gestão não autorizado.');
 return fetchPages(db,'/rest/v1/ice_expenses?select='+expenseFields+'&order=expense_date.desc,id.desc',token);
}
export async function saveExpense(db,token,draft){
 if(!token||await db.request('/rest/v1/rpc/ice_is_staff',{token,method:'POST',body:{}})!==true)throw Error('Acesso à gestão não autorizado.');
 const amount=Number(draft.amount);
 if(!expenseCategories.includes(draft.category)||!/^\d{4}-\d{2}-\d{2}$/.test(draft.expense_date)||!draft.description?.trim()||draft.description.trim().length>250||!Number.isFinite(amount)||amount<=0||amount>=1e10||Math.abs(amount*100-Math.round(amount*100))>0.00001)throw Error('Confira a data, categoria, descrição e valor em reais.');
 const body={expense_date:draft.expense_date,category:draft.category,description:draft.description.trim(),amount:Math.round(amount*100)/100};
 const result=await db.request('/rest/v1/ice_expenses'+(draft.id?'?id=eq.'+encodeURIComponent(draft.id)+'&version=eq.'+encodeURIComponent(draft.version):''),{token,method:draft.id?'PATCH':'POST',body,prefer:'return=representation'});
 if(!result?.[0])throw Error('Registro alterado em outro aparelho. Atualize os dados.');
 return result[0];
}
export async function voidExpense(db,token,row,reason){
 if(!token||await db.request('/rest/v1/rpc/ice_is_staff',{token,method:'POST',body:{}})!==true)throw Error('Acesso à gestão não autorizado.');
 if(!reason?.trim()||reason.trim().length>250)throw Error('Informe o motivo da anulação.');
 const result=await db.request('/rest/v1/ice_expenses?id=eq.'+encodeURIComponent(row.id)+'&version=eq.'+encodeURIComponent(row.version),{token,method:'PATCH',body:{voided:true,void_reason:reason.trim()},prefer:'return=representation'});
 if(!result?.[0])throw Error('Registro alterado em outro aparelho. Atualize os dados.');
 return result[0];
}
export function expenseCash(expenseResult,f){
 const active=expenseResult?.available?array(expenseResult.records).filter(x=>!x.voided):null;
 const valid=active!==null&&active.every(e=>validMoney(e.amount)!==null&&Number(e.amount)>0);
 const expenseTotal=valid?active.reduce((total,e)=>total+Math.round(Number(e.amount)*100),0)/100:null;
 // Expenses are paid cash outflows; production cost estimates are not subtracted again.
 // Direct fees/delivery are only counted when recorded; no bank balance is asserted.
 const complete=expenseTotal!==null&&f.feeMissing===0&&f.deliveryMissing===0&&f.cancelledPaid===0&&f.undatedFiado===0&&f.undatedOnline===0;
 return {expenseTotal,complete,calculatedCash:complete?Math.round((f.receivedOnline+f.receivedFiado-f.fees-f.deliveryCosts-expenseTotal)*100)/100:null};
}
