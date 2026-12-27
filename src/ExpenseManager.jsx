import React,{useState} from 'react';
import * as db from './ice-db.js';
import {expenseCategories,saveExpense,voidExpense} from './cloudReports.js';
const today=()=>{const p=new Intl.DateTimeFormat('fr-CA',{timeZone:'America/Araguaina',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());return ['year','month','day'].map(x=>p.find(v=>v.type===x).value).join('-')};
const blank=()=>({expense_date:today(),category:expenseCategories[0],description:'',amount:''});
const money=n=>Number(n).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
export default function ExpenseManager({token,expenses,busy,onChanged}){
 const [draft,setDraft]=useState(blank),[voidDraft,setVoidDraft]=useState(null),[working,setWorking]=useState(false),[message,setMessage]=useState('');
 const disabled=working||busy;
 const run=async fn=>{if(disabled)return;setWorking(true);setMessage('');try{await fn();setDraft(blank());setVoidDraft(null);await onChanged()}catch(e){setMessage(e.message||'Não foi possível salvar.')}finally{setWorking(false)}};
 if(!expenses?.available)return <p className="ice-cloud-error" role="alert">Despesas e auditoria não disponíveis. O saldo calculado permanece incompleto; solicite conferência do banco.</p>;
 return <section className="ice-expense-manager">
 <h3>Despesas pagas da loja</h3><p>Registre pagamentos de ingredientes e embalagens, energia, manutenção ou outras despesas gerais. Não repita as taxas InfinitePay ou os custos de entrega já lançados no pedido.</p>
 <form className="ice-expense-form" onSubmit={e=>{e.preventDefault();run(()=>saveExpense(db,token,draft))}}>
 <label>Data do pagamento<input required type="date" max={today()} value={draft.expense_date} onChange={e=>setDraft({...draft,expense_date:e.target.value})}/></label>
 <label>Categoria<select value={draft.category} onChange={e=>setDraft({...draft,category:e.target.value})}>{expenseCategories.map(c=><option key={c}>{c}</option>)}</select></label>
 <label>Descrição<input required maxLength={250} value={draft.description} onChange={e=>setDraft({...draft,description:e.target.value})}/></label>
 <label>Valor pago (R$)<input required type="number" min="0.01" max="9999999999.99" step="0.01" value={draft.amount} onChange={e=>setDraft({...draft,amount:e.target.value})}/></label>
 <button type="submit" className="primary small" disabled={disabled}>{draft.id?'Salvar alteração':'Registrar despesa'}</button>
 {draft.id&&<button type="button" className="ac-outline" onClick={()=>setDraft(blank())} disabled={disabled}>Cancelar edição</button>}
 </form>
 {message&&<p className="ice-cloud-error" role="alert">{message}</p>}
 <div className="ice-expense-list">
 {expenses.records.length===0&&<p>Nenhuma despesa registrada.</p>}
 {expenses.records.slice(0,100).map(e=><article className="ice-expense-row" key={e.id}><div><strong>{e.description}</strong><span>{e.expense_date.split('-').reverse().join('/')} · {e.category}</span>{e.voided&&<small>Anulada: {e.void_reason}</small>}</div><b>{money(e.amount)}</b>
 {!e.voided&&<div className="ice-cloud-actions"><button className="ac-outline" type="button" disabled={disabled} onClick={()=>{setVoidDraft(null);setDraft(e)}}>Editar</button><button className="ac-outline" type="button" disabled={disabled} onClick={()=>setVoidDraft({row:e,reason:''})}>Anular</button></div>}
 {voidDraft?.row.id===e.id&&<form className="ice-expense-void" onSubmit={ev=>{ev.preventDefault();run(()=>voidExpense(db,token,e,voidDraft.reason))}}><label>Motivo da anulação<input required maxLength={250} value={voidDraft.reason} onChange={ev=>setVoidDraft({...voidDraft,reason:ev.target.value})}/></label><p>O lançamento ficará no histórico e será retirado dos totais.</p><button className="primary small" type="submit" disabled={disabled}>Confirmar anulação</button><button className="ac-outline" type="button" onClick={()=>setVoidDraft(null)} disabled={disabled}>Voltar</button></form>}
 </article>)}
 {expenses.records.length>100&&<small>Exibindo 100 despesas mais recentes; o arquivo Excel contém todas.</small>}
 </div>
 </section>;
}
