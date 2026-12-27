# Ice Love Gourmet — Delícias da Marielly

Loja web mobile-first para pedidos de geladinhos artesanais em Palmas–TO, com React, Vite, Supabase e InfinitePay.

- Loja: https://ice-love-gourmet.vercel.app/
- Gestão autorizada: https://ice-love-gourmet.vercel.app/gestao
- Retirada: 1206 Sul, Alameda 28, Lote 10, Palmas–TO.
- Atendimento: WhatsApp (63) 99285-0171.

## Desenvolvimento

```bash
npm ci
npm run dev
npm run build
npm run preview
```

O build cria uma página própria para a gestão, com metadados de compartilhamento e noindex. A publicação deve seguir o fluxo GitHub/Vercel. O repositório não deve conter segredos de pagamento, chaves privilegiadas ou dados pessoais de clientes.

## Uso e dados

- Cardápio pesquisável, categorias, combos, sacola, retirada e entrega com taxas configuráveis.
- Cadastro e login de clientes, cupons, favoritos, endereços e histórico.
- Gestão: produtos, estoque, custos, pedidos, fiados e relatórios.
- Dados operacionais persistidos em Supabase; o armazenamento local serve somente aos estados auxiliares e dados antigos. O backup legado do navegador não substitui backup do banco.
- InfinitePay integra os pagamentos; a confirmação depende do servidor, não de parâmetros da URL.
- A autorização para gestão é verificada pelo backend. Não reutilize dados de outros projetos Supabase.

## SEO, PWA e manutenção

O sitemap contém apenas a loja pública. A página de gestão e a conta não devem ser indexadas. Os dados estruturados descrevem apenas o estabelecimento; não publicam promessas de horário, avaliação ou estoque.

Para instalar, use a opção de instalação do navegador compatível; no iPhone/iPad, abra no Safari, toque em Compartilhar e depois Adicionar à Tela de Início. O app necessita de conexão para pedidos: nunca entrega uma cópia antiga do checkout offline. O service worker libera cache apenas de arquivos de build identificados por hash, não de dados ou documentos.

Após publicar, conferir a loja e a gestão, a atualização de cardápio, sessão e o funcionamento offline. Não realizar pagamento real como parte de testes.
