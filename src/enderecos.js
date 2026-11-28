// Acha o ponto no mapa de um endereço escrito, pelo Nominatim (busca aberta sobre o OpenStreetMap).
// É um serviço externo e opcional: se não responder ou não achar, quem chama recebe null e o local fica sem ponto
// (o Despacho não pode parar por causa dele). Só o texto do endereço sai daqui, sem nome de ninguém.
//
// DESPACHO_GEOCODER: endereço do serviço (padrão: o Nominatim público) ou "off" para desligar.
// DESPACHO_GEOCODER_INTERVALO_MS: espera entre uma consulta e a seguinte (padrão 1100). O serviço público pede
// no máximo uma consulta por segundo; por isso as consultas saem em fila, uma de cada vez, para o sistema inteiro.

const base = () => (process.env.DESPACHO_GEOCODER || 'https://nominatim.openstreetmap.org').replace(/\/$/, '');
const intervalo = () => Number(process.env.DESPACHO_GEOCODER_INTERVALO_MS ?? 1100);
export const buscaLigada = () => process.env.DESPACHO_GEOCODER !== 'off';

const RAIO_KM = 6371, LONGE_KM = 60;
function distanciaKm(a, b) {
  const rad = (g) => (g * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * RAIO_KM * Math.asin(Math.sqrt(h));
}

let fila = Promise.resolve(), ultima = 0;
const guardadas = new Map(); // texto consultado → resposta (a mesma rua não é perguntada duas vezes)
function consultar(texto) {
  if (guardadas.has(texto)) return Promise.resolve(guardadas.get(texto));
  const vez = fila.then(async () => {
    const espera = ultima + intervalo() - Date.now();
    if (espera > 0) await new Promise((r) => setTimeout(r, espera));
    ultima = Date.now();
    try {
      const r = await fetch(`${base()}/search?format=jsonv2&limit=3&countrycodes=br&addressdetails=1&accept-language=pt-BR&q=${encodeURIComponent(texto)}`,
        { headers: { 'User-Agent': 'despacho/0.1' }, signal: AbortSignal.timeout(10_000) });
      if (!r.ok) return null;
      const j = await r.json();
      const lista = Array.isArray(j) ? j : null;
      if (lista) { if (guardadas.size > 5000) guardadas.clear(); guardadas.set(texto, lista); }
      return lista;
    } catch {
      return null;
    }
  });
  fila = vez.catch(() => {});
  return vez;
}

/**
 * Quão preciso é um resultado da busca:
 *   'exato'  achou o número da casa ou o próprio lugar (prédio, clínica, loja)
 *   'rua'    achou a rua, mas não a porta: serve para ordenar a rota; o entregador navega pelo endereço escrito
 *   'vago'   só o bairro ou a cidade: não serve
 */
export function classificar(r) {
  const a = r.address ?? {}, tipo = r.category ?? r.class;
  if (a.house_number || r.addresstype === 'building' || ['building', 'amenity', 'shop', 'office', 'healthcare', 'tourism', 'leisure', 'craft'].includes(tipo)) return 'exato';
  if (tipo === 'highway' || r.addresstype === 'road') return 'rua';
  return 'vago';
}

/**
 * "Rua das Flores, 120, Centro" → "Rua das Flores": o endereço só até o nome da rua. null se não há número.
 * O número da casa é o que vem no fim ou antes de vírgula ou traço; número seguido de palavra faz parte do nome
 * da rua ("Rua 13 de Maio").
 */
export function soARua(endereco) {
  const m = /^(.*?\p{L}.*?)[\s,]+(?:n[ºo°.]*\s*)?\d+\w?\s*(?:$|[,\-–/].*$)/u.exec(String(endereco).trim());
  return m ? m[1].replace(/[\s,]+$/, '') : null;
}

/**
 * @param endereco  o que está escrito (rua, número, bairro)
 * @param cidade    cidade, quando se sabe
 * @param perto     { lat, lng } de referência (a partida): resultado a mais de 60 km dali é descartado como engano
 * @returns { lat, lng, aproximado } ou null. aproximado = achou a rua, não a porta.
 */
export async function buscarPonto({ endereco, cidade = '', perto = null }) {
  const texto = String(endereco ?? '').trim();
  if (!buscaLigada() || texto.length < 5) return null;
  const tentativas = [[texto, cidade].filter(Boolean).join(', ')];
  const rua = soARua(texto);
  if (rua) tentativas.push([rua, cidade].filter(Boolean).join(', '));
  let naRua = null;
  for (const t of tentativas) {
    const lista = await consultar(t);
    for (const r of lista ?? []) {
      const p = { lat: Number(r.lat), lng: Number(r.lon) };
      if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
      if (perto?.lat != null && distanciaKm(perto, p) > LONGE_KM) continue;
      const c = classificar(r);
      if (c === 'exato') return { ...p, aproximado: false };
      if (c === 'rua' && !naRua) naRua = { ...p, aproximado: true };
    }
    if (naRua) return naRua;
  }
  return null;
}
