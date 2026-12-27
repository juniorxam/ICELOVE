// Only immutable, content-hashed Vite assets are cached. Never cache a document,
// checkout response, payment, Supabase API, customer or management data.
const CACHE='ice-love-v7';
const OFFLINE='<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#df0b5a"><title>Sem conexão | Ice Love</title><body style="font:16px system-ui;max-width:32rem;margin:12vh auto;padding:24px;background:#fff9f5;color:#471a2e"><main><h1>Você está sem conexão</h1><p>Reconecte para consultar sabores, valores e enviar pedidos. Nenhum pedido pode ser confirmado nesta tela.</p><p><a style="color:#c0004d;font-weight:bold" href="/">Tentar novamente</a></p></main></body></html>';
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(Promise.all([
  self.clients.claim(),
  caches.keys().then(keys=>Promise.all(keys.filter(n=>n.startsWith('ice-love-')&&n!==CACHE).map(n=>caches.delete(n))))
])));
self.addEventListener('fetch',e=>{
  const req=e.request, url=new URL(req.url);
  if(req.method!=='GET'||url.origin!==self.location.origin)return;
  if(req.mode==='navigate'){
    e.respondWith(fetch(req,{cache:'no-store'}).catch(()=>new Response(OFFLINE,{status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex'}})));
    return;
  }
  if(url.search || !/^\/assets\/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8,}\.(?:js|css|woff2|webp|png|jpg|svg)$/.test(url.pathname))return;
  e.respondWith((async()=>{
    try {
      const cache=await caches.open(CACHE);
      const cached=await cache.match(req);
      if(cached)return cached;
      const res=await fetch(req);
      if(res.ok&&res.type==='basic') await cache.put(req,res.clone()).catch(()=>{});
      return res;
    }catch{
      return fetch(req);
    }
  })());
});
