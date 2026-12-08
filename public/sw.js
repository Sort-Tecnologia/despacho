// Service worker da página do entregador: faz a página abrir mesmo sem sinal.
// Regra: com rede, sempre busca a versão nova (e guarda uma cópia); sem rede, serve a cópia guardada.
// Só cuida da casca (a página do entregador e os arquivos de /assets). A API nunca passa por aqui: dado de
// entrega vem sempre do servidor, e o que o entregador registra sem sinal fica na fila do próprio celular.
const CACHE = 'vapt-v1';
const CASCA = ['/assets/estilo.css', '/assets/comum.js', '/assets/entregador.js', '/assets/app.js', '/assets/icone.svg', '/assets/icone-192.png', '/assets/outfit-latin-wght-normal.woff2'];
// todas as rotas usam a mesma página, e todos os entregadores a mesma página do aplicativo: guarda-se uma cópia de cada

self.addEventListener('install', (ev) => ev.waitUntil(caches.open(CACHE).then((c) => c.addAll(CASCA)).then(() => self.skipWaiting())));
self.addEventListener('activate', (ev) => ev.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener('fetch', (ev) => {
  const u = new URL(ev.request.url);
  if (ev.request.method !== 'GET' || u.origin !== self.location.origin) return;
  const tipo = u.pathname.endsWith('.webmanifest') ? null : u.pathname.startsWith('/e/') ? '/e/_pagina' : u.pathname.startsWith('/m/') ? '/m/_pagina' : null;
  if (!tipo && !u.pathname.startsWith('/assets/')) return;
  const chave = tipo ?? ev.request;
  ev.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const resposta = await fetch(ev.request);
      if (resposta.ok) cache.put(chave, resposta.clone());
      return resposta;
    } catch (erro) {
      const guardada = await cache.match(chave);
      if (guardada) return guardada;
      throw erro;
    }
  })());
});
