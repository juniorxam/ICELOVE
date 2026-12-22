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
export const orders=async(token)=>{const list=await request(rest+'ice_orders?select=id,created_at,items,lines,customer,note,fulfillment,payment,subtotal,total,status,ice_payments(state,capture_method,paid_at)&order=created_at.desc&limit=1000',{token});return list.map(o=>({...o,payment_state:(Array.isArray(o.ice_payments)?o.ice_payments[0]:o.ice_payments)?.state||'pending',capture_method:(Array.isArray(o.ice_payments)?o.ice_payments[0]:o.ice_payments)?.capture_method,subtotal:Number(o.subtotal),total:Number(o.total),createdAt:o.created_at,time:new Date(o.created_at).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}))};
export const place=body=>request(rest+'rpc/ice_place_order',{method:'POST',body});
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

export async function paymentAction(body){const res=await fetch(BASE+'/functions/v1/quick-function',{method:'POST',headers:{apikey:KEY,'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store'});const data=await res.json();if(!res.ok)throw Error(data?.error||'Pagamento indisponível');return data;}

export async function shippingSettings(){const rows=await request(rest+'ice_shipping_settings?id=eq.1&select=id,enabled,free_above,rules,version');if(!rows?.[0])throw Error('Configurações de entrega indisponíveis');return rows[0]}
export const saveShippingSettings=(version,patch,token)=>updateState('ice_shipping_settings',version,patch,token);
