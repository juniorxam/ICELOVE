# Fidelidade Ice Love
A campanha está desativada por padrão. Somente equipe autenticada e autorizada pode configurar, pausar, reativar, consultar conta por UUID de pedido ou registrar recompensa entregue. A nova campanha conta pedidos criados a partir da ativação; reativar preserva a data inicial. Uma recompensa manual por conta/campanha. Não gera nem aplica cupom no checkout.
O cálculo usa ice_orders.customer_id (não nome, telefone ou metadados do usuário), status Entregue e ice_payments.state paid, paid_at, correspondência de valores em centavos. A tabela de pagamentos atualmente não contém estado estornado: a equipe deve conferir estorno no provedor antes de registrar o benefício; pedidos com cancelamento não contam. Não usar esta função como comprovante fiscal nem como estorno automático.
## Verificação depois da aplicação da migração (ambiente de teste)
1. Sem login: RPCs negadas e sem tabelas acessíveis. Login de cliente: consulta retorna enabled:false; configuração/revisão/admin devem negar.
2. Equipe: campanha desativada, campos vazios; ativa com meta e texto reais; nova campanha conta apenas pedidos posteriores.
3. Cliente A: pedidos de B, pendentes, cancelados, incompletos e sem valor conciliado não contam. Cliente B tem seu próprio progresso.
4. Meta atingida: revisão via UUID do pedido; confirmar somente benefício realmente entregue, depois de verificar estorno. A segunda confirmação é idempotente, sem mudar checkout. Repetir nova campanha para validar reset explícito; pausar esconde benefícios, reativar preserva data inicial.
5. Não use pagamentos reais para esses testes.
