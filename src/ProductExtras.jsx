import React,{useState} from 'react';
import {Check,Clock,IceCreamBowl,Truck,PackageCheck,Share2,Plus,Tag} from 'lucide-react';
import {money,progressFor,suggestProducts,offerText,infoText} from './product-extras-helpers.js';
import './product-extras.css';

export function OrderProgress({order}){
  const {kind,steps,index}=progressFor(order);
  const icons=[Check,IceCreamBowl,Truck,PackageCheck];
  if(kind==='cancelled')return <p className="il-tracking-note il-tracking-cancelled">Pedido cancelado. Para informações sobre o pagamento, fale com a loja.</p>;
  if(kind==='pending')return <p className="il-tracking-note"><Clock size={16} aria-hidden="true"/> {order.payment_state==='failed'?'Pagamento não concluído.':'Aguardando confirmação do pagamento.'} Acompanhe aqui após a confirmação.</p>;
  if(kind==='unknown')return <p className="il-tracking-note">Situação registrada: {order.status||'indisponível'}. Consulte a loja para mais informações.</p>;
  return <ol className="il-progress" aria-label="Etapas do pedido">{steps.map((step,i)=>{
    const Icon=icons[i];
    return <li key={step} className={i<index?'done':i===index?'current':''} aria-current={i===index?'step':undefined}><span className="il-step-icon"><Icon size={17} aria-hidden="true"/></span><span>{step}</span><small>{i<index?'Concluída':i===index?'Atual':'Próxima etapa'}</small></li>
  })}</ol>;
}

export function ProductInfo({product}){
  const [message,setMessage]=useState('');
  const combo=product.category==='Combos';
  const ingredients=infoText(product.ingredients),allergens=infoText(product.allergens);
  const share=async()=>{
    const title='Ice Love Gourmet · '+product.name;
    const text='Confira '+product.name+' na Ice Love Gourmet!';
    const url=new URL('https://ice-love-gourmet.vercel.app/');
    url.searchParams.set('sabor',String(product.name));url.hash='cardapio';
    try{
      if(navigator.share){await navigator.share({title,text,url:url.href});return;}
      if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text+' '+url.href);setMessage('Link copiado!');return;}
      setMessage('Use Compartilhar no navegador para enviar o cardápio.');
    }catch(e){if(e?.name!=='AbortError')setMessage('Não foi possível compartilhar. Tente pelo WhatsApp.');}
  };
  return <div className="il-extra"><details><summary>{combo?'Informações sobre os sabores':'Ingredientes e alergênicos'}</summary><p><strong>Ingredientes:</strong> {combo?'Variam conforme a seleção.':ingredients||'Consulte a loja para confirmar.'}</p><p><strong>Alergênicos:</strong> {combo?'Confira cada sabor escolhido.':allergens||'Informação não cadastrada. Consulte a loja.'}</p><p><a href="https://wa.me/5563992850171" target="_blank" rel="noopener noreferrer">Fale com a loja sobre alergias e restrições.</a></p></details><button type="button" className="il-share" onClick={share} aria-label={'Compartilhar '+product.name}><Share2 size={15} aria-hidden="true"/> Compartilhar</button>{message&&<small role="status">{message}</small>}</div>;
}

export function CatalogOffers({offers=[],onUseOffer,products=[],sold=()=>false,onCombo,storeOpen}){
  const coupons=offers.filter(o=>typeof o.code==='string'&&o.code.trim()).slice(0,4);
  const combo=products.find(p=>p.category==='Combos'&&p.available!==false&&!sold(p));
  if(!coupons.length&&!combo)return null;
  return <section className="il-promo" aria-label="Ofertas e combos"><h3><Tag size={18} aria-hidden="true"/> Ofertas e combos</h3><div className="il-promo-grid">{coupons.map(o=><article key={o.code}><strong>{offerText(o)}</strong><span>Cupom: {o.code}</span><small>{o.first_purchase?'Primeira compra · ':''}{Number(o.minimum)>0?'Mínimo '+money(o.minimum)+' · ':''}Sujeito às regras na sacola.</small><button type="button" disabled={!storeOpen} onClick={()=>onUseOffer(o.code)}>Usar cupom</button></article>)}{combo&&<article><strong>{combo.name}</strong><span>Escolha 4 geladinhos</span><small>Preço conforme os sabores escolhidos.</small><button type="button" disabled={!storeOpen} onClick={()=>onCombo(combo.id)}>Montar combo</button></article>}</div></section>;
}

export function CartSuggestions({products=[],cart={},sold,limit,storeOpen,onAdd}){
  if(!storeOpen)return null;
  const suggestions=suggestProducts(products,cart,sold,limit);
  if(!suggestions.length)return null;
  return <section className="il-suggestions" aria-label="Sugestões para a sacola"><h3>Leve mais um sabor?</h3>{suggestions.map(p=><div key={p.id}><span><strong>{p.name}</strong><small>{money(p.price)}</small></span><button type="button" onClick={()=>onAdd(p.id)} aria-label={'Adicionar '+p.name+' à sacola'}><Plus size={16} aria-hidden="true"/> Adicionar</button></div>)}</section>;
}
