import test from 'node:test';
import assert from 'node:assert/strict';
import {csv,reportRows,readCloudSnapshot,expenseCash,saveExpense,voidExpense} from '../src/cloudReports.js';
import {deriveFinance} from '../src/finance.js';

test('CSV preserves Portuguese text, quote, separators and neutralizes formulas',()=>{
 const out=csv([['Ação; café','"texto"','=HYPERLINK("x")','  +1','-7','@go','\tcmd',-3.25,12.5,null]]);
 assert.equal(out,'\uFEFF"Ação; café";"""texto""";"\'=HYPERLINK(""x"")";"\'  +1";"\'-7";"\'@go";"\'\tcmd";"-3,25";"12,5";""\r\n');
});
test('staff authorization is checked before exporting any private data',async()=>{
 let calls=0;await assert.rejects(()=>readCloudSnapshot({request:async()=>{calls++;return false}},'notstaff'),/autorizado/);assert.equal(calls,1);
});
test('snapshot uses paginated authorized records and excludes tokens/secrets',async()=>{
 let pages=0,auth=0;
 const db={request:async(path,{token})=>{
  assert.equal(token,'staff');
  if(path.includes('ice_is_staff')){auth++;return true}
  if(path.includes('ice_expenses?'))return path.includes('offset=0')?[{id:'exp',amount:5,voided:false,expense_date:'2026-12-21',category:'Marketing',description:'Arte'}]:[];if(path.includes('ice_expense_audit?')||path.includes('ice_ingredients?')||path.includes('ice_production_batches?')||path.includes('ice_production_usage?'))return [];assert.match(path,/created_at.desc,id.desc/);pages++;const match=path.match(/offset=(\d+)$/);
  const offset=Number(match[1]);return offset<2?[{id:'order'+offset,total:'10',subtotal:10,discount:0,created_at:'2026-12-21T00:00:00Z',status:'Pedido recebido',items:{1:1},customer:{name:'=x',access_token:'SECRET'},ice_payments:[{state:'paid',paid_at:'2026-12-21T01:00:00Z',secret:'SECRET'}]}]:[];
 },catalog:async()=>({products:[{id:1,name:'Morango',price:10,secret:'SECRET'}],is_open:true}),privateState:async()=>({costs:{1:2},fiados:[{id:2,name:'Cliente',amount:20,paid:5,cost:3,createdAt:'2026-12-21T00:00:00Z',receipts:[],secret:'SECRET'}]}),
 financeRecords:async()=>({order0:{cost_snapshot:2,provider_fee:1,delivery_cost:0,secret:'SECRET'},order1:{cost_snapshot:2,provider_fee:1,delivery_cost:0}}),shippingSettings:async()=>({id:1,secret:'SECRET'}),operations:async()=>({id:1}),stockAdmin:async()=>({1:{tracked:true,available:0,secret:'SECRET'}}),adminCoupons:async()=>[{coupon_code:'TESTE',secret:'SECRET'}]};
 const snap=await readCloudSnapshot(db,'staff');assert.equal(pages,3);assert.equal(auth,3);assert.equal(snap.orders.length,2);assert.ok(!JSON.stringify(snap).includes('SECRET'));assert.ok(!JSON.stringify(snap).includes('staff'));
 assert.equal(reportRows(snap,'fiados')[1][8],15);assert.match(csv(reportRows(snap,'orders')),/"'=x"/);
 const f=deriveFinance(snap.orders,snap.fiados,snap.products,null,snap.finance);assert.equal(f.revenue,40);assert.equal(f.receivedOnline,20);assert.equal(f.debt,15);assert.equal(f.netOnline,14);assert.equal(snap.expenses.available,true);assert.equal(snap.production.available,true);assert.equal(expenseCash(snap.expenses,f).expenseTotal,5);assert.equal(expenseCash(snap.expenses,f).calculatedCash,null);
});

test('expense edits and void use optimistic version and validate amount/motive',async()=>{
 const calls=[];
 const db={request:async(path,options)=>{calls.push({path,options});return path.includes('ice_is_staff')?true:[{id:'e'}]}};
 const draft={id:'e',version:3,expense_date:'2026-12-21',category:'Marketing',description:'Arte',amount:'7.25'};
 await saveExpense(db,'staff',draft);assert.match(calls[1].path,/version=eq.3/);assert.equal(calls[1].options.body.amount,7.25);
 await voidExpense(db,'staff',draft,'Duplicado');assert.equal(calls[3].options.body.voided,true);
 await assert.rejects(()=>saveExpense(db,'staff',{...draft,amount:0}),/Confira/);
 await assert.rejects(()=>voidExpense(db,'staff',draft,' '),/motivo/);
});
test('cash summary excludes voids and does not pretend unknown charges are zero',()=>{
 const s={available:true,records:[{amount:10,voided:false},{amount:99,voided:true}]},f={receivedOnline:100,receivedFiado:10,fees:5,deliveryCosts:4,feeMissing:0,deliveryMissing:0,cancelledPaid:0,undatedOnline:0,undatedFiado:0};
 assert.equal(expenseCash(s,f).calculatedCash,91);assert.equal(expenseCash(s,{...f,feeMissing:1}).calculatedCash,null);assert.equal(expenseCash(s,{...f,cancelledPaid:10}).calculatedCash,null);assert.equal(expenseCash({available:false},f).calculatedCash,null);
});
