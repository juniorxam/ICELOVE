import {readFileSync,writeFileSync} from 'node:fs';
const base=readFileSync('dist/index.html','utf8');
const title='Ice Love Gourmet | Painel de Gestão';
const desc='Área exclusiva da Ice Love: pedidos, estoque, produtos e financeiro. Acesso autorizado.';
const url='https://ice-love-gourmet.vercel.app/gestao';
const image='https://ice-love-gourmet.vercel.app/gestao-preview.png';
let html=base.replace(/<script[^>]*id="store-structured-data"[^>]*>[\s\S]*?<\/script>/,'').replace(/<link[^>]*rel="preload"[^>]*href="\/ice-love-produtos\.jpg"[^>]*>/,'').replace(/<noscript>[\s\S]*?<\/noscript>/,'<noscript><main><h1>Painel de gestão Ice Love</h1><p>Ative o JavaScript para acessar a área autorizada.</p></main></noscript>');
function change(regex,text){if(!regex.test(html))throw new Error('Management preview: missing '+regex);html=html.replace(regex,text)}
change(/<title>[^<]*<\/title>/,`<title>${title}</title>`);
change(/<meta name="description" content="[^"]*"\s*\/?\s*>/,`<meta name="description" content="${desc}"/>`);
change(/<link rel="canonical" href="[^"]*"\s*\/?\s*>/,`<link rel="canonical" href="${url}"/>`);
for(const [key,value] of Object.entries({'og:title':title,'og:description':desc,'og:url':url,'og:image':image,'og:image:type':'image/png','og:image:width':'1734','og:image:height':'907','og:image:alt':'Ice Love Gourmet — Painel de Gestão, pedidos, estoque e financeiro'})){
  change(new RegExp('<meta property="'+key+'" content="[^"]*"\\s*\\/?\\s*>'),`<meta property="${key}" content="${value}"/>`);
}
change(/<\/head>/,`<meta name="robots" content="noindex,nofollow"/><meta name="twitter:title" content="${title}"/><meta name="twitter:description" content="${desc}"/><meta name="twitter:image" content="${image}"/></head>`);
writeFileSync('dist/gestao.html',html);
