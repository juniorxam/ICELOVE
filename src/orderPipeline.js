// These stages mirror the server's existing status values; never guess a delivery event.
export const PIPELINE = [
  {key:'pending', label:'Pagamento pendente', detail:'Não preparar ainda'},
  {key:'received', label:'Pedidos recebidos', detail:'Pagamento confirmado'},
  {key:'preparing', label:'Em preparação', detail:'Separar os sabores'},
  {key:'ready', label:'Prontos / em entrega', detail:'Retirada ou entrega'},
  {key:'done', label:'Concluídos', detail:'Entregues'},
  {key:'cancelled', label:'Cancelados', detail:'Conferir o financeiro'},
  {key:'other', label:'Outros estados', detail:'Conferir o pedido'}
];
export const orderStage = order => {
  if(order.status==='Cancelado') return 'cancelled';
  if(order.status==='Entregue') return 'done';
  if(order.payment_state!=='paid') return 'pending';
  if(order.status==='Pedido recebido') return 'received';
  if(order.status==='Em preparação') return 'preparing';
  if(['Pronto para retirada','Saiu para entrega'].includes(order.status)) return 'ready';
  return 'other';
};
export const stageCounts = orders => {
  const result=Object.fromEntries(PIPELINE.map(s=>[s.key,0]));
  for(const order of orders) result[orderStage(order)]++;
  return result;
};
export const newlyPaid = (orders,seen) => orders
  .filter(o=>o.id!=null&&orderStage(o)==='received'&&!seen.has(String(o.id)))
  .map(o=>String(o.id));
