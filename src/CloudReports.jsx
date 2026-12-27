import React,{useEffect,useRef,useState} from 'react';
import * as db from './ice-db.js';
import {deriveFinance} from './finance.js';
import {readCloudSnapshot,csv,reportRows,expenseCash} from './cloudReports.js';
import './cloud-reports.css';
import ExpenseManager from './ExpenseManager.jsx';

const money=v=>v===null?'Não apurado':v.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const files=[['orders','Pedidos (Excel)'],['fiados','Fiados (Excel)'],['products','Cardápio e custos (Excel)']];
const download=(body,type,name)=>{
 const url=URL.createObjectURL(new Blob([body],{type}));
 const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
};
export default function CloudReports({token}){
 const [snapshot,setSnapshot]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[confirm,setConfirm]=useState(false);
 const lifecycle=useRef(0),lock=useRef(false);
 useEffect(()=>{setSnapshot(null);setConfirm(false);setBusy(false);setError('');return()=>{lifecycle.current++;lock.current=false}},[token]);
 async function refresh(){
  if(lock.current||!token)return;
  const id=++lifecycle.current;lock.current=true;setBusy(true);setError('');setSnapshot(null);setConfirm(false);
  try{const s=await readCloudSnapshot(db,token);if(id===lifecycle.current)setSnapshot(s)}
  catch(e){if(id===lifecycle.current)setError(e.message||'Não foi possível atualizar os relatórios.')}
  finally{if(id===lifecycle.current){setBusy(false);lock.current=false}}
 }
 const s=snapshot;
 const f=s?deriveFinance(s.orders,s.fiados,s.products,null,s.finance):null;
 const cash=f?expenseCash(s.expenses,f):null;
 async function exportFile(kind){
  if(!s||!token||lock.current)return;
  const id=lifecycle.current;lock.current=true;setBusy(true);setError('');
  try{
   if(await db.request('/rest/v1/rpc/ice_is_staff',{token,method:'POST',body:{}})!==true)throw Error('Acesso não autorizado.');
   if(id!==lifecycle.current)return;
   const date=s.capturedAt.slice(0,10);
   if(kind==='json'){
    if(!confirm)return;
    download(JSON.stringify(s,null,2),'application/json','ice-love-dados-'+date+'.json');setConfirm(false);
   }else download(csv(reportRows(s,kind)),'text/csv;charset=utf-8','ice-love-'+kind+'-'+date+'.csv');
  }catch(e){if(id===lifecycle.current)setError(e.message||'Exportação não concluída.')}
  finally{if(id===lifecycle.current){setBusy(false);lock.current=false}}
 }
 return <section className="ice-cloud-reports">
  <header className="ice-cloud-heading"><div><h2>Relatórios e cópia dos dados</h2><p>Consulte diretamente o banco da loja, sem depender deste aparelho.</p></div><button className="primary small" type="button" disabled={busy||!token} onClick={refresh}>{busy?'Aguarde…':s?'Atualizar dados':'Consultar banco'}</button></header>
  {error&&<p role="alert" className="ice-cloud-error">{error}</p>}
  {!s&&!busy&&<p>Para proteger os dados dos clientes, consulte o banco somente quando precisar do relatório.</p>}
  {s&&f&&<>
   <p className="ice-cloud-info" role="status">Consulta de {new Date(s.capturedAt).toLocaleString('pt-BR',{timeZone:'America/Araguaina'})} · {s.orders.length} pedidos · {s.fiados.length} registros de fiado.</p>
   <div className="ice-cloud-grid">
    {[
     ['Vendas registradas',f.revenue,'Pedidos pagos e vendas fiadas'],
     ['Recebimentos confirmados',f.receivedOnline+f.receivedFiado,'Valores brutos com data de pagamento'],
     ['Fiados a receber',f.debt,'Saldo em aberto, todos os períodos'],
     ['Taxas de pagamento registradas',f.fees,f.feeMissing+' pedido(s) pago(s) sem taxa informada'],
     ['Entregas registradas',f.deliveryCosts,f.deliveryMissing+' pedido(s) pago(s) sem custo de entrega'],
     ['Margem online após custos diretos',f.netOnline,'Não inclui despesas fixas, impostos ou estornos pendentes'],
     ['Despesas pagas registradas',cash.expenseTotal,'Sem duplicar taxas e entregas já registradas por pedido'],
     ['Saldo calculado dos lançamentos',cash.calculatedCash,cash.complete?'Recebimentos menos taxas, entregas e despesas pagas registradas; não é saldo bancário':'Incompleto: faltam lançamentos, custos, datas ou conciliação de cancelamentos']
    ].map(([label,value,caption])=><div key={label} className="ice-cloud-card"><span>{label}</span><strong>{money(value)}</strong><small>{caption}</small></div>)}
   </div>
   {(f.cancelledPaid>0||f.undatedOnline+f.undatedFiado>0)&&<p className="ice-cloud-info">A conferir: cancelados pagos {money(f.cancelledPaid)}; recebimentos sem data {money(f.undatedOnline+f.undatedFiado)}. Esses valores não são considerados caixa confirmado.</p>}
   <p>Não confunda margem após custos diretos com lucro líquido. O saldo calculado não comprova o saldo bancário nem inclui estornos, impostos ou despesas ainda não lançados.</p>
   <div className="ice-cloud-actions">{files.map(([kind,label])=><button key={kind} type="button" className="ac-outline" disabled={busy} onClick={()=>exportFile(kind)}>{label}</button>)}{s.production?.available&&<><button type="button" className="ac-outline" disabled={busy} onClick={()=>exportFile('ingredients')}>Ingredientes (Excel)</button><button type="button" className="ac-outline" disabled={busy} onClick={()=>exportFile('batches')}>Lotes (Excel)</button></>}{s.expenses?.available&&<button type="button" className="ac-outline" disabled={busy} onClick={()=>exportFile('expenses')}>Despesas (Excel)</button>}</div>
   {!s.production?.available&&<p>Dados de produção indisponíveis nesta consulta; não incluídos na cópia.</p>}
   <ExpenseManager token={token} expenses={s.expenses} busy={busy} onChanged={refresh}/>
   <aside className="ice-cloud-backup"><h3>Cópia de dados operacionais (JSON)</h3><p>Inclui pedidos, cardápio, custos, fiados, registros financeiros, produção, ingredientes, despesas/auditoria (quando disponíveis) e configurações acessíveis à gestão. Não é um backup integral do Supabase nem inclui credenciais, contas de autenticação, histórico de fidelidade ou arquivos de imagem; a restauração requer suporte técnico. A consulta não é uma transação única.</p><label><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/> Vou guardar o arquivo em local protegido, pois contém informações de clientes.</label><button className="primary small" type="button" disabled={busy||!confirm} onClick={()=>exportFile('json')}>Baixar cópia dos dados (JSON)</button><small>O arquivo em si não é criptografado. Não compartilhe por link público.</small></aside>
  </>}
 </section>;
}
