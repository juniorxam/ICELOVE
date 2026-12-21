# Ice Love Gourmet — Delícias da Marielly

Aplicação web mobile-first para delivery e retirada de geladinhos artesanais em Palmas-TO, construída com React, Vite e Lucide. A imagem de produtos enviada pela cliente está em `public/ice-love-produtos.jpg`.

## Executar localmente

```bash
npm install
npm run dev
```

Para gerar a versão de produção: `npm run build`.

## Funcionalidades

- Cardápio com oito produtos de exemplo, busca e filtros por categoria.
- Identidade visual rosa, creme e azul-turquesa; sabores a R$ 10 e combo com quatro unidades a R$ 40.
- Contato via WhatsApp `(63) 99285-0171`.
- Checkout para entrega ou retirada gratuita em `1206 Sul, Alameda 28, Lote 10`.
- Sacola com quantidades, subtotal, taxa base e observações.
- Checkout com endereço adaptado a Palmas, dados do cliente e escolha entre Pix e cartão.
- Confirmação e acompanhamento do pedido.
- Painel de gestão com resumo de vendas, gráfico semanal, sabores mais vendidos, clientes frequentes, custo unitário e lucro bruto estimado.
- Caderneta de fiados com pagamentos parciais, vencimentos e saldo em aberto.
- Relatório do painel pronto para impressão ou “Salvar como PDF” pelo navegador.
- Gestão local de pedidos, produtos, preços e disponibilidade.
- Manifesto e service worker para instalação como PWA.

## Persistência e integrações

Pedidos, produtos, abertura da loja e fiados ficam no armazenamento local do navegador e não são compartilhados entre dispositivos. Pix, cartão, consulta de CEP e atualização em tempo real ainda precisam de integração com serviços externos. Para uso compartilhado, conecte um banco de dados e autenticação de administradora.
