import { palmasLotsGzip } from "./palmas-lots.ts";
import { palmasCeps } from "./palmas-ceps.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const json=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:cors});
const dig=(v:unknown)=>String(v??"").replace(/\D/g,"");
const norm=(v:unknown)=>String(v??"").trim().toLowerCase();
const lotNumber=(v:unknown)=>/^(?:(?:lt|lote|n[.º°]?)\s*)?0*([1-9][0-9]*)\s*([a-z]?)$/i.exec(String(v??"").trim())?.slice(1).join("").toLowerCase()||"";
type Pt={lon:number,lat:number};
let indexPromise:Promise<Record<string,Record<string,[number,number]>>>|undefined;
function loadLots(){return indexPromise??=(async()=>{const bytes=Uint8Array.from(atob(palmasLotsGzip),v=>v.charCodeAt(0));return await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).json()})()}
async function get(url:string){const response=await fetch(url,{signal:AbortSignal.timeout(9000),headers:{Accept:"application/json"}});if(!response.ok)throw Error("Serviço de localização indisponível. Tente novamente.");return response.json()}
function locate(index:Record<string,Record<string,[number,number]>>,cep:string,lot:string,allowCep:boolean):Pt{
 const point=index[cep]?.[lot];
 if(point)return {lon:point[0]/100000,lat:point[1]/100000};
 const fallback=palmasCeps[cep];if(allowCep&&fallback&&fallback[2]<=150&&fallback[3]>=2)return {lon:fallback[0],lat:fallback[1]};
 throw Error("Não localizamos o lote com segurança. Confira CEP e lote ou combine a entrega com a loja.");
}
type Band={min_km:number;max_km:number|null;price:number};
function feeFor(km:number,rules:Band[]){let rule=rules.find(b=>b.min_km<=km&&km<=(b.max_km??Infinity));if(!rule){const prev=rules.filter(b=>b.max_km!==null&&b.max_km<km).sort((a,b)=>(b.max_km??Infinity)-(a.max_km??Infinity))[0],next=rules.filter(b=>b.min_km>km).sort((a,b)=>a.min_km-b.min_km)[0];if(prev&&next&&next.min_km-(prev.max_km??Infinity)<=0.100001)rule=prev}if(!rule||!Number.isFinite(rule.price)||rule.price<0)throw Error("Frete a combinar: endereço fora da área de cálculo automático.");return rule.price}
function directKm(a:Pt,b:Pt){const rad=(x:number)=>x*Math.PI/180,dLat=rad(b.lat-a.lat),dLon=rad(b.lon-a.lon),v=Math.sin(dLat/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(dLon/2)**2;return 6371*2*Math.atan2(Math.sqrt(v),Math.sqrt(Math.max(0,1-v)))}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});if(req.method!=="POST")return json({error:"Método não permitido"},405);
 try{
 const body=await req.json(),cep=dig(body.cep),lot=lotNumber(body.house);
 if(!/^\d{8}$/.test(cep)||!lot||!String(body.street||"").trim()||!String(body.quadra||"").trim()||[body.street,body.quadra,body.house].some(x=>String(x).length>100))throw Error("Informe CEP, quadra, alameda e lote válidos.");
 const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
 const {data:settings,error:settingsError}=await db.from("ice_shipping_settings").select("enabled,free_above,rules,version").eq("id",1).maybeSingle();
 if(settingsError||!settings||!settings.enabled||!Array.isArray(settings.rules))throw Error("A entrega automática está indisponível. Você ainda pode retirar na loja.");
 const postal=await get("https://viacep.com.br/ws/"+cep+"/json/");
 if(postal.erro||norm(postal.localidade)!=="palmas"||postal.uf!=="TO")throw Error("A entrega automática está disponível em Palmas-TO.");
 const normalize=(x:unknown)=>norm(x).normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ");
 const expected=normalize(postal.logradouro),entered=normalize(String(body.quadra)+" "+String(body.street));
 if(expected&&!entered.includes(expected)&&!expected.includes(normalize(body.street)))throw Error("O endereço não corresponde ao CEP consultado.");
 const index=await loadLots(),origin=locate(index,"77024528","10",true),dest=locate(index,cep,lot,true);
 const straight=directKm(origin,dest);let km:number;
 if(straight<0.01)km=0.01;else{
 const data=await get("https://router.project-osrm.org/route/v1/driving/"+origin.lon+","+origin.lat+";"+dest.lon+","+dest.lat+"?overview=false&steps=false");
 const meters=Number(data?.routes?.[0]?.distance);if(data?.code!=="Ok"||!Number.isFinite(meters)||meters<=0||meters/1000+Math.max(0.25,straight*0.03)<straight||meters/1000/straight<0.97)throw Error("Não conseguimos validar a rota pelas ruas. Tente novamente.");
 km=Number((meters/1000).toFixed(2));}
 const fee=feeFor(km,settings.rules);const threshold=Number(settings.free_above);
 
 const key=[cep,norm(body.quadra),norm(body.street),norm(body.house)];
 const id=crypto.randomUUID();
 const {error}=await db.from("ice_shipping_quotes").insert({id,address_key:key,fee,distance_km:km,free_above:threshold,rules_version:settings.version});
 if(error)throw Error("Não foi possível registrar o frete. Tente novamente.");
 return json({quote_id:id,distance_km:km,fee,free_above:threshold,precision:index[cep]?.[lot]?"lot":"cep",origin_precision:index["77024528"]?.["10"]?"lot":"cep"});
 }catch(e){return json({error:e instanceof Error?e.message:"Não foi possível calcular o frete"},400)}
});
