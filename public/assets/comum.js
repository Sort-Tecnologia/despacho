// Utilidades das telas: chamadas à API, montagem de elementos e recado na tela.

export async function api(caminho, { metodo = 'GET', corpo } = {}) {
  let r;
  try {
    r = await fetch(caminho, { method: metodo, headers: corpo ? { 'Content-Type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined });
  } catch {
    // quem chama distingue "sem sinal" (dá para tentar depois) de "o servidor recusou"
    throw Object.assign(new Error('Sem conexão com o servidor.'), { semConexao: true });
  }
  const dados = await r.json().catch(() => ({}));
  if (r.status === 401 && !caminho.startsWith('/api/entrar') && !caminho.startsWith('/api/e/')) { location.href = '/entrar'; throw new Error('Sessão expirada.'); }
  if (!r.ok) throw new Error(dados.erro || `Erro ${r.status}`);
  return dados;
}

/** el('div.cartao', { onclick }, 'texto', outroElemento) — o texto entra como texto, nunca como HTML. */
export function el(seletor, ...resto) {
  const [tag, ...classes] = seletor.split('.');
  const no = document.createElement(tag || 'div');
  if (classes.length) no.className = classes.join(' ');
  for (const r of resto.flat()) {
    if (r == null || r === false) continue;
    if (r instanceof Node) no.append(r);
    else if (typeof r === 'object') {
      for (const [k, v] of Object.entries(r)) {
        if (v == null || v === false) continue;
        if (k.startsWith('on')) no.addEventListener(k.slice(2), v);
        else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden' || k === 'selected') no[k] = v;
        else no.setAttribute(k, v === true ? '' : v);
      }
    } else no.append(String(r));
  }
  return no;
}

let relogio;
export function recado(texto, erro = false) {
  let r = document.getElementById('recado');
  if (!r) { r = el('div', { id: 'recado', role: 'status' }); document.body.append(r); }
  r.textContent = texto;
  r.className = erro ? 'erro' : '';
  r.hidden = false;
  clearTimeout(relogio);
  relogio = setTimeout(() => { r.hidden = true; }, erro ? 6000 : 3000);
}

/** Roda uma ação de botão: trava o botão, mostra o erro como recado. */
export async function agir(botao, fn) {
  if (botao) botao.disabled = true;
  try { return await fn(); } catch (e) { recado(e.message, true); } finally { if (botao) botao.disabled = false; }
}

export const dataBR = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
export const horaBR = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
export const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

export const DESFECHOS = { entregue: 'Entregue', ausente: 'Ausente', local_fechado: 'Local fechado', mudou_endereco: 'Mudou de endereço', nao_atende_mais: 'Não atende mais', recusou: 'Recusou' };

/** Etiqueta da situação de uma entrega, do jeito que a pessoa precisa ler. */
export function situacao(e) {
  if (e.estado === 'entregue') return ['Entregue', 'ok'];
  if (e.estado === 'em_rota') return ['Em rota', 'marca'];
  if (e.estado === 'cancelada') return ['Cancelada', ''];
  if (e.estado === 'falhou') return [DESFECHOS[e.desfecho] ?? 'Não entregue', 'erro'];
  if (!e.local_id) return ['Sem local', 'erro'];
  if (e.local_com_ponto === false) return ['Sem ponto no mapa', 'alerta'];
  return ['Pronta', 'ok'];
}

/** Link que abre o trajeto no Google Maps (funciona em qualquer celular, sem aplicativo próprio). */
export function linkMapa(p) {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(alvoNoMapa(p))}`;
}

// Como dizer ao Google onde é: a coordenada quando o ponto é certo; o endereço escrito quando o ponto é só
// aproximado (ele serve para ordenar a rota, não para navegar).
function alvoNoMapa(p) {
  const texto = [p.endereco || p.nome, p.cidade].filter(Boolean).join(', ');
  return p.lat != null && (!p.ponto_aproximado || !p.endereco) ? `${p.lat},${p.lng}` : texto;
}

/** O mesmo destino no Waze, para quem dirige com ele. */
export function linkWaze(p) {
  const exato = p.lat != null && (!p.ponto_aproximado || !p.endereco);
  return `https://waze.com/ul?${exato ? `ll=${p.lat}%2C${p.lng}` : `q=${encodeURIComponent(alvoNoMapa(p))}`}&navigate=yes`;
}

/** "40 m", "1,2 km". */
export const distanciaTexto = (m) => (m == null ? null : m < 1000 ? `${Math.round(m)} m` : `${(Math.round(m / 100) / 10).toLocaleString('pt-BR')} km`);

/**
 * Links que abrem várias paradas de uma vez no Google Maps, na ordem dada. O Google aceita até 10 destinos por
 * link, então a rota sai em trechos. Sem `partida`, o primeiro trecho sai de onde a pessoa está.
 */
export function linksGoogle(paradas, partida = null) {
  const links = [];
  for (let i = 0; i < paradas.length; i += 10) {
    const trecho = paradas.slice(i, i + 10), origem = i === 0 ? partida : paradas[i - 1];
    const u = new URLSearchParams({ api: '1', travelmode: 'driving', destination: alvoNoMapa(trecho.at(-1)) });
    if (origem) u.set('origin', alvoNoMapa(origem));
    if (trecho.length > 1) u.set('waypoints', trecho.slice(0, -1).map(alvoNoMapa).join('|'));
    links.push({ de: i + 1, ate: i + trecho.length, url: `https://www.google.com/maps/dir/?${u}` });
  }
  return links;
}

/** "agora", "há 40 s", "há 3 min", "há 2 h": há quanto tempo algo aconteceu. */
export function haQuanto(iso) {
  if (!iso) return '';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 15) return 'agora';
  if (s < 90) return `há ${s} s`;
  if (s < 5400) return `há ${Math.round(s / 60)} min`;
  return `há ${Math.round(s / 3600)} h`;
}
/** Minutos desde a meia-noite → "08:30". */
export const horaMin = (min) => (min == null ? '' : `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`);
/** "08:30" → minutos desde a meia-noite (null se vazio). */
export const minDaHora = (texto) => { const m = /^(\d{2}):(\d{2})/.exec(texto ?? ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
/** [[480, 720], [840, 1080]] → "08:00–12:00 e 14:00–18:00". Vazio quando o local recebe a qualquer hora. */
export const horariosTexto = (h) => (h?.length ? h.map(([a, b]) => `${horaMin(a)}–${horaMin(b)}`).join(' e ') : '');
/** Hora do relógio daqui a tantos segundos: "14:32". */
export const horaDaqui = (segundos) => new Date(Date.now() + segundos * 1000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

export const kmTexto = (metros) => (metros == null ? null : `${(Math.round(metros / 100) / 10).toLocaleString('pt-BR')} km`);
export function tempoTexto(segundos) {
  if (segundos == null) return null;
  const min = Math.max(1, Math.round(segundos / 60));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

/** Aceita "-7.22, -35.88" ou um link do Google Maps e devolve { lat, lng } ou null. */
export function lerCoordenada(texto) {
  const t = String(texto ?? '');
  const m = /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(t) || /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(t) || /[?&](?:q|query|ll|destination)=(-?\d+\.\d+),(-?\d+\.\d+)/.exec(t) || /^\s*(-?\d{1,2}[.,]\d+)\s*[,; ]\s*(-?\d{1,3}[.,]\d+)\s*$/.exec(t);
  if (!m) return null;
  const lat = Number(m[1].replace(',', '.')), lng = Number(m[2].replace(',', '.'));
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

// ── identidade ──────────────────────────────────────────────────────────────
const noSvg = (texto) => { const t = document.createElement('template'); t.innerHTML = texto; return t.content.firstChild; };
/** A marca do Vapt (desenho fixo, sem dado de ninguém). */
export const logo = () => noSvg('<svg viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="vapt-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffb02e"/><stop offset="1" stop-color="#ff5c1a"/></linearGradient></defs><rect width="32" height="32" rx="9" fill="url(#vapt-g)"/><path d="M12.6 11.2l4.6 10.3 6.3-14.4" fill="none" stroke="#0d0422" stroke-width="3.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.6 13.4h4.2M7.2 18h3.4" stroke="#0d0422" stroke-width="2.5" stroke-linecap="round"/></svg>');
const ICONES = {
  navegar: '<path d="M3 11l18-8-8 18-2-8z"/>',
  baixar: '<path d="M12 4v11m0 0l-4-4m4 4l4-4M5 20h14"/>',
  mais: '<path d="M12 5v14M5 12h14"/>',
  seta: '<path d="M9 6l6 6-6 6"/>',
  volta: '<path d="M15 6l-6 6 6 6"/>',
  certo: '<path d="M5 12.500l4.500 4.500L19 7.500"/>',
  celular: '<rect x="7" y="3" width="10" height="18" rx="2.500"/><path d="M11 17.500h2"/>',
  relogio: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  telefone: '<path d="M5 4h4l2 5-2.500 1.500a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z"/>',
  atualizar: '<path d="M20 11a8 8 0 10-2.300 5.700M20 5v6h-6"/>',
};
/** Ícone de traço, na cor do texto em volta. */
export const icone = (nome) => noSvg(`<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONES[nome].replace(/(\d)\.(\d)00/g, '$1.$2')}</svg>`);

/** Quilômetros em linha reta entre dois pontos { lat, lng }. */
export function distanciaKm(a, b) {
  const rad = (g) => (g * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
