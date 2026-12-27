import React,{useEffect,useRef,useState} from 'react';
import {Bell, BellOff, ClipboardList} from 'lucide-react';
import {PIPELINE,stageCounts,newlyPaid} from './orderPipeline.js';
import './order-pipeline.css';

// A short functional alert tone, only after the manager explicitly enables audio.
function cue(ctx){
  if(!ctx||ctx.state!=='running')return;
  const osc=ctx.createOscillator(),gain=ctx.createGain(),now=ctx.currentTime;
  osc.type='sine';osc.frequency.setValueAtTime(660,now);
  gain.gain.setValueAtTime(0,now);gain.gain.linearRampToValueAtTime(.09,now+.025);
  gain.gain.exponentialRampToValueAtTime(.001,now+.24);
  osc.connect(gain);gain.connect(ctx.destination);osc.start(now);osc.stop(now+.26);
}
export function OrderPipeline({orders,selected,onStage}){
  const counts=stageCounts(orders);
  return <section className="ice-pipeline" aria-label="Etapas dos pedidos">
    <div className="ice-pipeline-head"><ClipboardList size={18}/><strong>Pedidos por etapa</strong><span>Selecione uma etapa para filtrar</span></div>
    <div className="ice-pipeline-grid">
      {PIPELINE.filter(s=>s.key!=='other'||counts.other>0).map(stage=><button type="button" key={stage.key} className={'ice-pipeline-tile ice-'+stage.key} aria-pressed={selected===stage.key} onClick={()=>onStage(selected===stage.key?'all':stage.key)}><span>{stage.label}</span><b>{counts[stage.key]}</b><small>{stage.detail}</small></button>)}
    </div>
  </section>
}
export function NewOrderAlert({orders,onOrders}){
  const seen=useRef(null),context=useRef(null),audioEnabled=useRef(false);
  const [sound,setSound]=useState(false),[pending,setPending]=useState([]),[feedback,setFeedback]=useState('');
  useEffect(()=>{
    if(seen.current===null){seen.current=new Set(orders.filter(o=>o.payment_state==='paid').map(o=>String(o.id)));return}
    const fresh=newlyPaid(orders,seen.current);
    orders.filter(o=>o.payment_state==='paid').forEach(o=>seen.current.add(String(o.id)));
    if(fresh.length){setPending(v=>[...new Set([...v,...fresh])]);if(audioEnabled.current)try{cue(context.current)}catch{setFeedback('Não foi possível reproduzir o alerta sonoro.')}} 
  },[orders]);
  useEffect(()=>()=>{if(context.current)context.current.close().catch(()=>{})},[]);
  const toggle=async()=>{
    if(audioEnabled.current){audioEnabled.current=false;setSound(false);setFeedback('Som desativado.');return}
    try {
      const Constructor=window.AudioContext||window.webkitAudioContext;
      if(!Constructor)throw Error('Áudio indisponível');
      if(!context.current||context.current.state==='closed')context.current=new Constructor();
      await context.current.resume();
      if(context.current.state!=='running')throw Error('Áudio bloqueado');
      cue(context.current);audioEnabled.current=true;setSound(true);setFeedback('Som ativo enquanto o painel estiver aberto.');
    }catch{audioEnabled.current=false;setSound(false);setFeedback('O navegador bloqueou o som. O alerta visual continua ativo.')}
  };
  return <section className="ice-alert-bar" aria-label="Alertas de pedidos">
    <button type="button" className="ac-outline" aria-pressed={sound} onClick={toggle}>{sound?<Bell size={17}/>:<BellOff size={17}/>} {sound?'Som ativo':'Ativar som de pedidos'}</button>
    <span className="ice-alert-desc" role="status">{feedback||'Novos pedidos pagos são destacados com o painel aberto.'}</span>
    {pending.length>0&&<div className="ice-order-notice" role="status"><b>{pending.length} {pending.length===1?'novo pedido pago!':'novos pedidos pagos!'}</b><button type="button" className="primary small" onClick={()=>{setPending([]);onOrders()}}>Ver pedidos</button><button type="button" className="ac-outline" onClick={()=>setPending([])}>Dispensar</button></div>}
  </section>
}
