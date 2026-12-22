import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const json=(data:unknown,code=200)=>new Response(JSON.stringify(data),{status:code,headers:cors});
const uuid=(v:unknown)=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const guestToken=(v:unknown)=>typeof v==="string"&&/^[A-Za-z0-9_-]{43}$/.test(v);
async function hashToken(token:string){const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,"0")).join("")}
function equalHash(a:string,b:string){if(a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0}
const safeId=(v:unknown)=>typeof v==="string"&&v.length>0&&v.length<=200&&/^[a-zA-Z0-9_.:-]+$/.test(v);
const origin="https://ice-love-gourmet.vercel.app";
const base="https://api.checkout.infinitepay.io";
function verifiedLink(value:unknown){if(typeof value!=="string")throw Error("Link não recebido");const u=new URL(value);if(u.protocol!=="https:"||!["checkout.infinitepay.com.br","checkout.infinitepay.io","buy.infinitepay.io","buy.infinitepay.com.br"].includes(u.hostname)||u.username||u.password)throw Error("Link inválido");return u.href}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});if(req.method!=="POST")return json({error:"Método não permitido"},405);
 const key=(Deno.env.get("INFINITEPAY_API_KEY")||Deno.env.get("ICELOVE"))?.trim(),handle=Deno.env.get("INFINITEPAY_HANDLE")?.trim().replace(/^\$/,""),dbUrl=Deno.env.get("SUPABASE_URL"),dbKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!key||!handle||!dbUrl||!dbKey)return json({error:"Pagamento online ainda não disponível. Fale com a loja."},503);
 const db=createClient(dbUrl,dbKey,{auth:{persistSession:false}});
 async function provider(path:string,body:unknown){const res=await fetch(base+path,{method:"POST",headers:{"X-Api-Key":key!,"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});return res}
 try{
  const raw=await req.text();if(raw.length>20000)return json({error:"Requisição inválida"},400);
  const body=JSON.parse(raw),mode=body.action??"webhook",orderId=body.order_id??body.order_nsu;
  if(!uuid(orderId)||!["create","status","webhook"].includes(mode))return json({error:"Pedido inválido"},400);
  const {data:order,error:orderErr}=await db.from("ice_orders").select("id,total,status,created_at,customer_id").eq("id",orderId).maybeSingle();
  if(orderErr||!order)return json({error:"Pedido não encontrado"},404);
  if(mode!=="webhook"){
   if(order.customer_id){
    const bearer=req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if(!bearer)return json({error:"Entre na sua conta para consultar este pagamento."},401);
    const {data:identity,error:authError}=await db.auth.getUser(bearer);
    if(authError||identity.user?.id!==order.customer_id)return json({error:"Pedido não encontrado."},404);
   }else{
    const {data:access,error:accessError}=await db.from("ice_order_access").select("access_hash,legacy").eq("order_id",orderId).maybeSingle();
    if(accessError||!access)return json({error:"Pedido não encontrado."},404);
    if(!access.legacy){
     if(!guestToken(body.access_token))return json({error:"Abra este pedido no aparelho utilizado na compra."},401);
     const actual=String(access.access_hash||"").replace(/^\\x/i,"").toLowerCase();
     if(!equalHash(actual,await hashToken(body.access_token)))return json({error:"Pedido não encontrado."},404);
    }
   }
  }
  const {data:allowed,error:limitError}=await db.rpc("ice_payment_allow",{p_order:orderId,p_bucket:mode});
  if(limitError)return json({error:"Consulta indisponível. Tente novamente."},503);
  if(allowed!==true)return json({error:"Muitas consultas. Aguarde um minuto."},429);
  const expected=Math.round(Number(order.total)*100);if(!Number.isSafeInteger(expected)||expected<100)return json({error:"Valor inválido"},400);
  let {data:pay,error:payErr}=await db.from("ice_payments").select("*").eq("order_id",orderId).maybeSingle();
  if(payErr)return json({error:"Não foi possível consultar o pagamento"},503);
  if(mode==="create"){
   if(order.status==="Cancelado")return json({error:"Pedido cancelado"},409);
   if(pay?.state==="paid")return json({state:"paid"});
   if(pay?.state==="pending"&&pay.checkout_url&&Date.parse(pay.expires_at)>Date.now())return json({state:"pending",url:verifiedLink(pay.checkout_url)});
   if(pay)return json({error:"Já existe uma tentativa de pagamento. Se o link venceu ou a situação estiver incerta, fale com a loja antes de tentar pagar novamente."},409);
   if(Date.now()-Date.parse(order.created_at)>3600000)return json({error:"Pedido antigo. Fale com a loja."},409);
   const expiry=new Date(Date.now()+30*60000).toISOString();
   const {error:insertErr}=await db.from("ice_payments").insert({order_id:orderId,amount_cents:expected,state:"creating",expires_at:expiry});
   if(insertErr)return json({error:"Pagamento em preparação ou já existente. Consulte novamente."},409);
   try{
    const res=await provider("/links",{handle,order_nsu:orderId,items:[{quantity:1,price:expected,description:"Ice Love Gourmet - pedido "+orderId.slice(-8)}],redirect_url:origin+"/?payment=return",webhook_url:dbUrl+"/functions/v1/quick-function",options:{single_payment:true,valid_until:expiry,payment_methods_enabled:["pix","credit_card"],require_delivery_address:false}});
    if(!res.ok)throw Error("Resposta do provedor não aprovada");
    const data=await res.json(),url=verifiedLink(data.url);
    const {error:saveErr}=await db.from("ice_payments").update({state:"pending",checkout_url:url}).eq("order_id",orderId).eq("state","creating");
    if(saveErr)throw Error("Falha ao registrar o link");
    return json({state:"pending",url});
   }catch{
    await db.from("ice_payments").update({state:"uncertain"}).eq("order_id",orderId).eq("state","creating");
    return json({error:"Não foi possível confirmar a criação do link. Pedido preservado; fale com a loja para evitar cobrança duplicada."},503);
   }
  }
  if(!pay)return json({state:"pending"});
  if(pay.state==="paid")return json({state:"paid"});
  const slug=body.slug??body.invoice_slug,tx=body.transaction_nsu;
  if(!safeId(slug)||!safeId(tx))return mode==="status"?json({state:pay.state}):json({error:"Identificadores ausentes"},400);
  // Webhook has no signature. Never trust event fields or browser return values.
  const res=await provider("/payment_check",{handle,order_nsu:orderId,transaction_nsu:tx,slug});
  if(!res.ok)return json({error:"Não foi possível verificar o pagamento"},503);
  const checked=await res.json();
  if(checked.success!==true||checked.paid!==true)return mode==="webhook"?json({error:"Pagamento não verificado"},400):json({state:"pending"});
  if(checked.amount!==pay.amount_cents||checked.amount!==expected||!Number.isSafeInteger(checked.paid_amount)||checked.paid_amount<expected||!["pix","credit_card"].includes(checked.capture_method))return json({error:"Pagamento divergente. Conferência manual necessária."},409);
  const {error:writeErr}=await db.from("ice_payments").update({state:"paid",transaction_nsu:tx,invoice_slug:slug,capture_method:checked.capture_method,paid_amount_cents:checked.paid_amount,paid_at:new Date().toISOString()}).eq("order_id",orderId).neq("state","paid");
  if(writeErr)return json({error:"Falha ao registrar confirmação"},503);
  return json({state:"paid"});
 }catch{return json({error:"Não foi possível consultar o pagamento. Tente novamente ou fale com a loja."},503)}
});
