const BASE='https://stqdqyvmolzcprcmzefy.supabase.co';
const KEY="sb_publishable_3jwr1cDm1X5TKWOH1kNs0Q_ZLa6W6N_";
export async function request(path,{token,method='GET',body,prefer}={}){
 const headers={apikey:KEY,'Content-Type':'application/json'};
 if(token)headers.Authorization='Bearer '+token;
 if(prefer)headers.Prefer=prefer;
 const res=await fetch(BASE+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store'});
 let data;try{data=await res.json()}catch{data=null}
 if(!res.ok){const error=new Error(data?.message||data?.msg||'Não foi possível conectar ao banco');error.status=res.status;throw error}
 return data;
}
const rest='/rest/v1/';
export const catalog=async()=>{const rows=await request(rest+'ice_store?id=eq.1&select=id,products,is_open,version');if(!rows?.[0])throw new Error('Cardápio indisponível');return rows[0]};
export const login=async(email,password)=>{
 const session=await request('/auth/v1/token?grant_type=password',{method:'POST',body:{email,password}});
 const token=session.access_token;
 if(!token||await request(rest+'rpc/ice_is_staff',{token,method:'POST',body:{}})!==true)throw new Error('Acesso não autorizado para a loja.');
 return token;
};
export const logout=token=>request('/auth/v1/logout',{token,method:'POST'});
export const privateState=async(token)=>{const r=await request(rest+'ice_management?id=eq.1&select=id,costs,fiados,version',{token});if(!r?.[0])throw new Error('Acesso à gestão não autorizado');return r[0]};
export const orders=async(token)=>{const list=await request(rest+'ice_orders?select=id,created_at,items,lines,customer,note,fulfillment,payment,subtotal,total,discount,coupon_code,coupon_gift,status,ice_payments(state,capture_method,paid_at)&order=created_at.desc&limit=1000',{token});return list.map(o=>({...o,payment_state:(Array.isArray(o.ice_payments)?o.ice_payments[0]:o.ice_payments)?.state||'pending',capture_method:(Array.isArray(o.ice_payments)?o.ice_payments[0]:o.ice_payments)?.capture_method,subtotal:Number(o.subtotal),total:Number(o.total),createdAt:o.created_at,time:new Date(o.created_at).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}))};
export const place=(body,token)=>request(rest+'rpc/ice_place_order_secure',{method:'POST',body,token});
export async function updateState(table,version,patch,token){
 const rows=await request(rest+table+'?id=eq.1&version=eq.'+version,{token,method:'PATCH',body:{...patch,version:version+1},prefer:'return=representation'});
 if(!rows?.[0])throw new Error('Os dados mudaram em outro aparelho. Atualize a página e tente novamente.');
 return rows[0];
}
export async function status(id,old,next,token){
 const rows=await request(rest+'ice_orders?id=eq.'+encodeURIComponent(id)+'&status=eq.'+encodeURIComponent(old),{token,method:'PATCH',body:{status:next},prefer:'return=representation'});
 if(!rows?.[0])throw new Error('Pedido já alterado. Atualize a lista.');
}

export async function shippingQuote(address){const res=await fetch(BASE+'/functions/v1/ice-calculate-shipping',{method:'POST',headers:{apikey:KEY,Authorization:'Bearer '+"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN0cWRxeXZtb2x6Y3ByY216ZWZ5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc4NDg3NDMsImV4cCI6MjExMzQyNDc0M30.CiEi7bDG091kroPYv5wva7bBwYiv-n8nz9Y9TYSlUUg",'Content-Type':'application/json'},body:JSON.stringify({cep:address.cep,quadra:address.quadra,street:address.street,house:address.house}),cache:'no-store'});const data=await res.json();if(!res.ok||!data?.quote_id||!Number.isFinite(data.fee))throw Error(data?.error||'Não foi possível calcular o frete');return data;}

const pendingKey='icelove.pending.order.v2',accessKey='icelove.order.access.v1';
export function newOrderAccess(){return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
export async function orderSignature(body,uid){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([body,uid||null])));return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')}
export function pendingOrder(){try{const p=JSON.parse(sessionStorage.getItem(pendingKey)||'null');return p?.id&&p?.signature&&p?.access?p:null}catch{return null}}
export function rememberPending(p){try{if(p)sessionStorage.setItem(pendingKey,JSON.stringify(p));else sessionStorage.removeItem(pendingKey)}catch{}}
export function rememberOrderAccess(id,access){try{const old=JSON.parse(sessionStorage.getItem(accessKey)||'{}');const rows=Object.entries({...old,[id]:access}).slice(-32);sessionStorage.setItem(accessKey,JSON.stringify(Object.fromEntries(rows)))}catch{}}
function orderAccess(id){try{return JSON.parse(sessionStorage.getItem(accessKey)||'{}')[id]||null}catch{return null}}
export async function paymentAction(body,token){const headers={apikey:KEY,'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const res=await fetch(BASE+'/functions/v1/quick-function',{method:'POST',headers,body:JSON.stringify({...body,access_token:orderAccess(body.order_id)}),cache:'no-store'});const data=await res.json();if(!res.ok)throw Error(data?.error||'Pagamento indisponível');return data;}

export async function shippingSettings(){const rows=await request(rest+'ice_shipping_settings?id=eq.1&select=id,enabled,free_above,rules,version');if(!rows?.[0])throw Error('Configurações de entrega indisponíveis');return rows[0]}
export const saveShippingSettings=(version,patch,token)=>updateState('ice_shipping_settings',version,patch,token);

const customerSessionKey='icelove.customer.session.v1';
export function rememberCustomer(session){if(session?.access_token&&!session.expires_at)session={...session,expires_at:Math.floor(Date.now()/1000)+Number(session.expires_in||3600)};try{if(session?.access_token&&session?.user?.id)sessionStorage.setItem(customerSessionKey,JSON.stringify(session));else sessionStorage.removeItem(customerSessionKey)}catch{}return session}
export function currentCustomer(){try{return JSON.parse(sessionStorage.getItem(customerSessionKey)||'null')}catch{return null}}
export async function customerLogin(email,password){return rememberCustomer(await request('/auth/v1/token?grant_type=password',{method:'POST',body:{email,password}}))}
export async function customerSignup(email,password){return request('/auth/v1/signup?redirect_to='+encodeURIComponent('https://ice-love-gourmet.vercel.app/?account=confirmed'),{method:'POST',body:{email,password}})}
export async function refreshCustomer(session){if(!session?.refresh_token)return null;try{return rememberCustomer(await request('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:session.refresh_token}}))}catch{rememberCustomer(null);return null}}
export async function googleCustomer(){const b=crypto.getRandomValues(new Uint8Array(32));const b64=x=>btoa(String.fromCharCode(...x)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');const verifier=b64(b),challenge=b64(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));sessionStorage.setItem('icelove.pkce',verifier);const q=new URLSearchParams({provider:'google',redirect_to:location.origin+'/?account=google',code_challenge:challenge,code_challenge_method:'s256'});location.assign(BASE+'/auth/v1/authorize?'+q)}
export async function completeGoogle(code){const verifier=sessionStorage.getItem('icelove.pkce');if(!verifier)throw Error('Abra novamente o login Google neste navegador.');sessionStorage.removeItem('icelove.pkce');return rememberCustomer(await request('/auth/v1/token?grant_type=pkce',{method:'POST',body:{auth_code:code,code_verifier:verifier}}))}
export async function customerProfile(token,uid){const r=await request(rest+'ice_customer_profiles?select=name,phone&user_id=eq.'+encodeURIComponent(uid),{token});return r?.[0]||null}
export async function saveCustomerProfile(token,uid,name,phone){const prev=await customerProfile(token,uid);const patch={name,phone,updated_at:new Date().toISOString()};const rows=await request(rest+'ice_customer_profiles'+(prev?'?user_id=eq.'+encodeURIComponent(uid):''),{token,method:prev?'PATCH':'POST',prefer:'return=representation',body:prev?patch:{user_id:uid,...patch}});if(!rows?.[0])throw Error('Não foi possível salvar o cadastro');return rows[0]}
export async function customerOrders(token,uid){const list=await request(rest+'ice_orders?select=id,created_at,total,subtotal,discount,coupon_code,coupon_gift,fulfillment,status,lines,customer,payment,ice_payments(state,capture_method,paid_at)&customer_id=eq.'+encodeURIComponent(uid)+'&order=created_at.desc&limit=100',{token});return list.map(o=>({...o,total:Number(o.total),payment_state:(Array.isArray(o.ice_payments)?o.ice_payments[0]:o.ice_payments)?.state||'pending'}))}
export const couponPreview=(token,body)=>request(rest+'rpc/ice_preview_coupon',{method:'POST',body,token});
export const adminCoupons=token=>request(rest+'ice_coupons?select=*&order=coupon_code.asc',{token});
export async function saveAdminCoupon(token,body,version){if(version===null){const rows=await request(rest+'ice_coupons',{token,method:'POST',prefer:'return=representation',body});if(!rows?.[0])throw Error('Não foi possível criar cupom');return rows[0]}const {coupon_code,...patch}=body;const rows=await request(rest+'ice_coupons?coupon_code=eq.'+encodeURIComponent(coupon_code)+'&version=eq.'+version,{token,method:'PATCH',prefer:'return=representation',body:{...patch,version:version+1}});if(!rows?.[0])throw Error('Cupom foi alterado. Atualize a lista.');return rows[0]}

// Profile preferences are not authorization attributes. RLS continues to use the authenticated user ID.
export async function saveCustomerMetadata(token,patch){const r=await request('/auth/v1/user',{token,method:'PUT',body:{data:patch}});if(!r?.id)throw Error('Não foi possível salvar sua preferência');return r}

export const stockAvailability=()=>request(rest+'rpc/ice_stock_availability',{method:'POST',body:{}});
export const stockAdmin=token=>request(rest+'rpc/ice_stock_admin',{token,method:'POST',body:{}});
export const stockSet=(token,body)=>request(rest+'rpc/ice_stock_set',{token,method:'POST',body});
export const expireOrder=(token,id)=>request(rest+'rpc/ice_stock_expire_order',{token,method:'POST',body:{p_id:id}});
export async function operations(){const d=await request(rest+'ice_operations?id=eq.1&select=id,schedule_enabled,hours,estimate_min,estimate_max,version');if(!d?.[0])throw Error('Configurações de atendimento indisponíveis');return d[0]}
export const saveOperations=(version,patch,token)=>updateState('ice_operations',version,patch,token);
export const financeRecords=token=>request(rest+'rpc/ice_finance_get',{token,method:'POST',body:{}});
export const saveFinance=(token,body)=>request(rest+'rpc/ice_finance_set',{token,method:'POST',body});
export const couponOffers=()=>request(rest+'rpc/ice_coupon_offers',{method:'POST',body:{}});
export function productImage(p){if(typeof p?.image_key==='string'&&/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(p.image_key))return BASE+'/storage/v1/object/public/ice-product-images/'+encodeURIComponent(p.image_key);if(typeof p?.image==='string'&&/^[\w.-]+\.(png|jpe?g|webp)$/i.test(p.image))return '/products/'+encodeURIComponent(p.image);return null}
export async function uploadProductImage(token,file){const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[file?.type];if(!ext||!file||file.size<1||file.size>2097152)throw Error('Selecione JPG, PNG ou WebP de até 2 MB.');const key=crypto.randomUUID()+'.'+ext;const r=await fetch(BASE+'/storage/v1/object/ice-product-images/'+encodeURIComponent(key),{method:'POST',headers:{apikey:KEY,Authorization:'Bearer '+token,'Content-Type':file.type,'x-upsert':'false',cacheControl:'3600'},body:file});if(!r.ok)throw Error('Não foi possível enviar a foto. Confira o formato e a permissão.');return key}
