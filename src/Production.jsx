import React,{useEffect,useRef,useState,useMemo} from 'react';
import {request} from './ice-db.js';
import './production.css';

const rest='/rest/v1/';
const money=n=>Number(n||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const today=()=>{const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Araguaina',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const get=k=>parts.find(p=>p.type===k)?.value;return get('year')+'-'+get('month')+'-'+get('day')};
const dateLabel=d=>d?d.split('-').reverse().join('/'):'—';
const qty=n=>Number(n).toLocaleString('pt-BR',{maximumFractionDigits:3});
const freshIngredient=()=>({id:null,name:'',unit:'kg',quantity:'',unit_cost:'',minimum:'0',version:0});
const freshBatch=()=>({product_id:'',lot:'',made_on:today(),expires_on:'',units:'',additional_cost:'0',notes:'',uses:{}});
const numberField=(value,min,max,precision)=>{
 if(String(value).trim()==='')throw Error('Preencha todos os campos numéricos.');
 const n=Number(value);
 if(!Number.isFinite(n)||n<min||n>max||Math.abs(n*10**precision-Math.round(n*10**precision))>0.00001)throw Error('Confira as quantidades e valores informados.');
 return n;
};
export default function Production({token,products=[]}){
 const [ingredients,setIngredients]=useState([]),[batches,setBatches]=useState([]),[draft,setDraft]=useState(freshIngredient),[batch,setBatch]=useState(freshBatch),[ready,setReady]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[saving,setSaving]=useState(false),[mode,setMode]=useState('all'),[showIngredient,setShowIngredient]=useState(false);
 const lock=useRef(false), batchKey=useRef(null),generation=useRef(0);
 const load=async()=>{
  const g=++generation.current;
  try{
   const [i,b]=await Promise.all([
    request(rest+'ice_ingredients?select=id,name,unit,quantity,unit_cost,minimum,version&order=name.asc&limit=1000',{token}),
    request(rest+'ice_production_batches?select=id,lot,product_id,product_name,made_on,expires_on,units,additional_cost,notes,ice_production_usage(ingredient_name,unit,quantity,unit_cost)&order=created_at.desc&limit=200',{token})
   ]);
   if(g===generation.current){setIngredients(i||[]);setBatches(b||[]);setReady(true);setError('')}
  }catch(e){if(g===generation.current){setReady(false);setError('Não foi possível consultar a produção. '+e.message)}}
 };
 useEffect(()=>{setReady(false);load();return()=>{generation.current++}},[token]);
 const startIngredient=i=>{setDraft(i?{...i}:freshIngredient());setShowIngredient(true);setMessage('')};
 const updateIngredient=(key,value)=>setDraft(d=>({...d,[key]:value}));
 const updateBatch=(key,value)=>{batchKey.current=null;setBatch(b=>({...b,[key]:value}));};
 const updateUse=(id,value)=>{batchKey.current=null;setBatch(b=>({...b,uses:{...b.uses,[id]:value}}))};
 const saveIngredient=async e=>{
  e.preventDefault();if(lock.current||!ready)return;
  setError('');setMessage('');lock.current=true;setSaving(true);
  try{
   const body={name:draft.name.trim(),unit:draft.unit,quantity:numberField(draft.quantity,0,100000000,3),unit_cost:numberField(draft.unit_cost,0,1000000,4),minimum:numberField(draft.minimum,0,100000000,3)};
   if(!body.name)throw Error('Informe o nome do ingrediente.');
   const rows=await request(rest+'ice_ingredients'+(draft.id?'?id=eq.'+draft.id+'&version=eq.'+draft.version:''),{token,method:draft.id?'PATCH':'POST',body:{...body,version:draft.id?Number(draft.version)+1:0},prefer:'return=representation'});
   if(!rows?.length)throw Error('O saldo mudou. Atualize os dados antes de editar novamente.');
   setShowIngredient(false);setDraft(freshIngredient());setMessage('Ingrediente salvo.');await load();
  }catch(e){setError(e.message)}
  finally{lock.current=false;setSaving(false)}
 };
 const saveBatch=async e=>{
  e.preventDefault();if(lock.current||!ready)return;
  setMessage('');setError('');lock.current=true;setSaving(true);
  try{
   const uses=Object.entries(batch.uses).filter(([,v])=>String(v).trim()!=='').map(([ingredient_id,v])=>({ingredient_id,quantity:numberField(v,0.001,100000000,3)}));
   if(!batch.product_id||!batch.lot.trim()||!batch.made_on||!batch.expires_on||batch.expires_on<batch.made_on||batch.made_on>today())throw Error('Confira sabor, identificação e datas.');
   const body={p_id:batchKey.current||crypto.randomUUID(),p_lot:batch.lot.trim(),p_product_id:batch.product_id,p_made_on:batch.made_on,p_expires_on:batch.expires_on,p_units:numberField(batch.units,1,100000,0),p_additional_cost:numberField(batch.additional_cost,0,1000000,4),p_notes:batch.notes.trim(),p_uses:uses};
   batchKey.current=body.p_id;
   await request(rest+'rpc/ice_record_production',{token,method:'POST',body});
   setBatch(freshBatch());batchKey.current=null;setMessage('Lote registrado e ingredientes descontados.');await load();
  }catch(e){setError(e.message)}
  finally{lock.current=false;setSaving(false)}
 };
 const batchCost=useMemo(()=>Object.entries(batch.uses).reduce((sum,[id,value])=>sum+(Number(value)||0)*Number(ingredients.find(i=>i.id===id)?.unit_cost||0),Number(batch.additional_cost)||0),[batch,ingredients]);
 const current=today(),soon=new Date(current+'T12:00:00Z');soon.setUTCDate(soon.getUTCDate()+7);const threshold=soon.toISOString().slice(0,10);
 const state=b=>b.expires_on<current?'expired':b.expires_on<=threshold?'soon':'ok';
 const displayed=batches.filter(b=>mode==='all'||mode===state(b));
 const low=ingredients.filter(i=>Number(i.quantity)<=Number(i.minimum));
 return <section className="ice-prod admin-content">
  <div className="ice-prod-head"><div><h2>Produção e ingredientes</h2><p>Organize receitas por lote, custo de fabricação e prazo de validade.</p></div><button className="ac-outline" type="button" onClick={load} disabled={saving}>Atualizar</button></div>
  <p className="ice-prod-info">O controle de validade registra a fabricação; não representa o saldo para venda. Atualize o estoque do cardápio separadamente após conferir os lotes físicos.</p>
  {message&&<p role="status" className="ice-prod-good">{message}</p>}{error&&<p role="alert" className="ice-prod-alert">{error}</p>}
  {!ready?<p>Dados não disponíveis. Atualize para consultar.</p>:<>
   <div className="ice-prod-metrics"><div><b>{ingredients.length}</b><small>Ingredientes</small></div><div><b>{low.length}</b><small>Saldo no mínimo ou abaixo</small></div><div><b>{batches.filter(b=>state(b)==='soon').length}</b><small>Lotes com validade em até 7 dias</small></div><div><b>{batches.filter(b=>state(b)==='expired').length}</b><small>Registros de lotes vencidos</small></div></div>
   <div className="ice-prod-card">
    <div className="ice-prod-head"><h3>Ingredientes</h3><button className="primary small" onClick={()=>startIngredient(null)} disabled={saving}>Novo ingrediente</button></div>
    {showIngredient&&<form onSubmit={saveIngredient}><div className="ice-prod-grid">
      <label>Ingrediente<input required maxLength={120} value={draft.name} onChange={e=>updateIngredient('name',e.target.value)}/></label>
      <label>Unidade<select value={draft.unit} disabled={!!draft.id} onChange={e=>updateIngredient('unit',e.target.value)}>{['kg','g','L','ml','un'].map(u=><option key={u}>{u}</option>)}</select></label>
      <label>Saldo físico<input required type="number" min="0" max="100000000" step="0.001" value={draft.quantity} onChange={e=>updateIngredient('quantity',e.target.value)}/></label>
      <label>Custo por {draft.unit} (R$)<input required type="number" min="0" max="1000000" step="0.0001" value={draft.unit_cost} onChange={e=>updateIngredient('unit_cost',e.target.value)}/></label>
      <label>Saldo mínimo<input required type="number" min="0" step="0.001" max="100000000" value={draft.minimum} onChange={e=>updateIngredient('minimum',e.target.value)}/></label>
     </div><p className="ice-prod-sub">Para entrada de mercadoria ou correção, informe o novo saldo físico total.</p><div className="ice-prod-actions"><button className="primary small" disabled={saving}>Salvar ingrediente</button><button type="button" className="ac-outline" disabled={saving} onClick={()=>setShowIngredient(false)}>Cancelar</button></div></form>}
    <div className="ice-prod-list">{ingredients.map(i=><article key={i.id}><div><strong>{i.name}</strong><small>{qty(i.quantity)} {i.unit} · {money(i.unit_cost)}/{i.unit}</small>{Number(i.quantity)<=Number(i.minimum)&&<span className="ice-prod-chip soon">Repor</span>}</div><button className="ac-outline" onClick={()=>startIngredient(i)} disabled={saving}>Editar saldo/custo</button></article>)}{!ingredients.length&&<p>Nenhum ingrediente cadastrado.</p>}</div>
   </div>
   <div className="ice-prod-card"><h3>Registrar fabricação</h3><p className="ice-prod-sub">Informe o lote e o consumo de ingredientes. As quantidades serão descontadas juntas e o custo registrado não muda quando o preço do insumo é atualizado.</p>
    <form onSubmit={saveBatch}><div className="ice-prod-grid">
      <label>Sabor<select required value={batch.product_id} onChange={e=>updateBatch('product_id',e.target.value)}><option value="">Selecione</option>{products.filter(p=>p.category!=='Combos').map(p=><option key={p.id} value={String(p.id)}>{p.name}</option>)}</select></label>
      <label>Identificação do lote<input required maxLength={80} placeholder="Ex.: NIN-0001" value={batch.lot} onChange={e=>updateBatch('lot',e.target.value)}/></label>
      <label>Fabricação<input required type="date" max={current} value={batch.made_on} onChange={e=>updateBatch('made_on',e.target.value)}/></label>
      <label>Validade<input required type="date" min={batch.made_on} value={batch.expires_on} onChange={e=>updateBatch('expires_on',e.target.value)}/></label>
      <label>Unidades produzidas<input required type="number" min="1" max="100000" step="1" value={batch.units} onChange={e=>updateBatch('units',e.target.value)}/></label>
      <label>Outros custos do lote (R$)<input required type="number" min="0" max="1000000" step="0.0001" value={batch.additional_cost} onChange={e=>updateBatch('additional_cost',e.target.value)}/></label>
     </div>
     <h4>Consumo de ingredientes (opcional)</h4><div className="ice-prod-grid">{ingredients.map(i=><label key={i.id}>{i.name} ({i.unit}) · saldo {qty(i.quantity)}<input type="number" min="0.001" max={i.quantity || 0} step="0.001" placeholder="Não utilizado" value={batch.uses[i.id]??''} onChange={e=>updateUse(i.id,e.target.value)}/></label>)}</div>
     <label>Observações<textarea maxLength={500} value={batch.notes} onChange={e=>updateBatch('notes',e.target.value)}/></label>
     <p className="ice-prod-info">Custo estimado do lote: <b>{money(batchCost)}</b> · por unidade: <b>{Number(batch.units)>0?money(batchCost/Number(batch.units)):'—'}</b>. Não inclui custos não informados.</p>
     <button className="primary small" disabled={saving}>Registrar lote e descontar ingredientes</button>
    </form>
   </div>
   <div className="ice-prod-card"><div className="ice-prod-head"><div><h3>Histórico de fabricação</h3><small>Até os 200 registros mais recentes; validade não determina saldo de venda.</small></div><label>Filtrar<select value={mode} onChange={e=>setMode(e.target.value)}><option value="all">Todos</option><option value="soon">Vencem em até 7 dias</option><option value="expired">Vencidos</option><option value="ok">Validade maior que 7 dias</option></select></label></div>
   <div className="ice-prod-list">{displayed.map(b=>{const cost=(b.ice_production_usage||[]).reduce((s,i)=>s+Number(i.quantity)*Number(i.unit_cost),Number(b.additional_cost));const t=state(b);return <article key={b.id}><div><strong>{b.product_name} · {b.lot}</strong><small>{b.units} produzidos · fabricação {dateLabel(b.made_on)} · validade {dateLabel(b.expires_on)}</small><small>{money(cost)} no lote · {money(cost/b.units)} por unidade</small><span className={'ice-prod-chip '+t}>{t==='expired'?'Data vencida':t==='soon'?'Vencimento próximo':'Data vigente'}</span><details><summary>Ver custos e observações</summary>{(b.ice_production_usage||[]).map((i,index)=><p key={index}>{i.ingredient_name}: {qty(i.quantity)} {i.unit} · {money(Number(i.quantity)*Number(i.unit_cost))}</p>)}<p>Outros custos: {money(b.additional_cost)}</p>{b.notes&&<p>{b.notes}</p>}</details></div></article>})}{!displayed.length&&<p>Nenhum lote neste filtro.</p>}</div></div>
  </>}
 </section>;
}
