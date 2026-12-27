// Offline regression suite for the real Edge Function source.
// Run with Node >=22.13: node --test tests/payment-edge.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
import {createHash,webcrypto} from 'node:crypto';
const source=process.env.ICE_TEST_SOURCE ?? readFileSync(new URL('../supabase/functions/ice-payment/index.ts',import.meta.url),'utf8');
const js=stripTypeScriptTypes(source.replace(/^import .*;\s*$/gm,''));
const id='00000000-0000-4000-8000-000000000001', guest='g'.repeat(43), hash=createHash('sha256').update(guest).digest('hex');
function setup({state=null,owner=null,orderStatus='Pedido recebido',providerCheck={success:true,paid:true,amount:2800,paid_amount:2800,capture_method:'pix'},providerUrl='https://checkout.infinitepay.io/example',providerError=false,allow=true}={}){
  const records={ice_orders:{id,total:28,status:orderStatus,created_at:new Date().toISOString(),customer_id:owner},ice_order_access:{access_hash:hash,legacy:false},ice_payments:state?{order_id:id,state,amount_cents:2800,checkout_url:providerUrl,expires_at:new Date(Date.now()+60000).toISOString()}:null};
  let handler;const calls=[];
  function from(table){
    let operation='select',value,filters=[];
    const match=row=>row&&filters.every(([type,k,v])=>(type==='eq'?row[k]===v:row[k]!==v));
    const q={select(){return q},eq(k,v){filters.push(['eq',k,v]);return q},neq(k,v){filters.push(['neq',k,v]);return q},async maybeSingle(){const row=records[table]; // mock order_id key for access table
      return {data:row&&(table==='ice_order_access'||match(row))?{...row}:null,error:null}},
      insert(v){operation='insert';value=v;return q},update(v){operation='update';value=v;return q},then(ok,fail){try{assert.equal(table,'ice_payments');let error=null;if(operation==='insert'){if(records[table])error={code:'23505'};else records[table]={...value}}else if(operation==='update'&&match(records[table]))Object.assign(records[table],value);return Promise.resolve({error}).then(ok,fail)}catch(e){return Promise.reject(e).then(ok,fail)}}};
    return q;
  }
  const db={from,rpc:async()=>({data:allow,error:null}),auth:{getUser:async bearer=>({data:{user:{id:bearer==='owner-token'?owner:'other-user'}},error:null})}};
  runInNewContext(js,{Deno:{env:{get:()=> 'fake-secret'},serve:f=>{handler=f}},createClient:()=>db,crypto:webcrypto,TextEncoder,URL,Date,Response,AbortSignal,fetch:async(url,options)=>{
      // This function is the ONLY fetch implementation in the VM. No network.
      const endpoint=new URL(url).pathname;assert.ok(['/links','/payment_check'].includes(endpoint));
      calls.push({endpoint,body:JSON.parse(options.body)});
      if(providerError)throw Error('simulated unavailable provider');
      return Response.json(endpoint==='/links'?{url:providerUrl}:providerCheck);
    }});
  return {records,calls,async post(body,headers={}){const response=await handler(new Request('https://mock.invalid',{method:'POST',body:JSON.stringify(body),headers}));return {status:response.status,data:await response.json()}}};
}
const create={action:'create',order_id:id,access_token:guest};
const callback={order_nsu:id,slug:'invoice-test',transaction_nsu:'tx-test',paid:true,amount:2800};
test('guest ownership required before creating a link',async()=>{let e=setup();assert.equal((await e.post({...create,access_token:'x'.repeat(43)})).status,404);assert.equal(e.calls.length,0);assert.equal(e.records.ice_payments,null)});
test('account owner only',async()=>{let e=setup({owner:'owner'});assert.equal((await e.post(create)).status,401);assert.equal((await e.post(create,{Authorization:'Bearer other-token'})).status,404);assert.equal((await e.post(create,{Authorization:'Bearer owner-token'})).status,200);assert.equal(e.calls.length,1)});
test('server total used, valid pending link reused without another charge',async()=>{let e=setup();let a=await e.post({...create,total:1});let b=await e.post(create);assert.equal(a.status,200);assert.deepEqual(a,b);assert.equal(e.calls.length,1);assert.equal(e.calls[0].body.items[0].price,2800);assert.equal(e.calls[0].body.options.single_payment,true)});
test('concurrent requests create one provider link',async()=>{let e=setup();let res=await Promise.all([e.post(create),e.post(create)]);assert.ok(res.some(x=>x.status===200));assert.ok(res.every(x=>[200,409].includes(x.status)));assert.equal(e.calls.length,1)});
test('lost provider response leaves uncertain and refuses retry',async()=>{let e=setup({providerError:true});assert.equal((await e.post(create)).status,503);assert.equal(e.records.ice_payments.state,'uncertain');assert.equal((await e.post(create)).status,409);assert.equal(e.calls.length,1)});
test('invalid payment link refused',async()=>{let e=setup({providerUrl:'https://example.invalid/payment'});assert.equal((await e.post(create)).status,503);assert.equal(e.records.ice_payments.state,'uncertain')});
test('cancelled order cannot create link',async()=>{let e=setup({orderStatus:'Cancelado'});assert.equal((await e.post(create)).status,409);assert.equal(e.calls.length,0)});
test('forged paid webhook not accepted without provider verification',async()=>{let e=setup({state:'pending',providerCheck:{success:true,paid:false}});assert.equal((await e.post(callback)).status,400);assert.equal(e.records.ice_payments.state,'pending')});
test('wrong amount or capture method not accepted',async()=>{for(const patch of [{amount:1},{paid_amount:1},{capture_method:'unknown'}]){let e=setup({state:'pending',providerCheck:{success:true,paid:true,amount:2800,paid_amount:2800,capture_method:'pix',...patch}});assert.equal((await e.post(callback)).status,409);assert.equal(e.records.ice_payments.state,'pending')}});
test('verified payment and replay are idempotent',async()=>{let e=setup({state:'pending'});assert.equal((await e.post(callback)).data.state,'paid');assert.equal(e.records.ice_payments.state,'paid');assert.equal((await e.post(callback)).data.state,'paid');assert.equal(e.calls.length,1)});
test('rate limit prevents provider request',async()=>{let e=setup({allow:false});assert.equal((await e.post(create)).status,429);assert.equal(e.calls.length,0)});
