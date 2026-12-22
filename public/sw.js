const CACHE='ice-love-v5';
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(Promise.all([self.clients.claim(),caches.keys().then(keys=>Promise.all(keys.filter(n=>n.startsWith('ice-love-')&&n!==CACHE).map(n=>caches.delete(n))))])));
self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||new URL(e.request.url).origin!==self.location.origin)return;if(e.request.mode==='navigate')e.respondWith(fetch(e.request).catch(()=>new Response('Sem conexão. Reconecte para consultar o cardápio e enviar pedidos.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}})));});
