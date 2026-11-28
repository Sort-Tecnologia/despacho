// Trajeto por ruas, pelo OSRM (roteador aberto sobre o OpenStreetMap).
// Dá duas coisas que a linha reta não dá: o tempo de carro entre os pontos, respeitando mão de rua, e o desenho
// do caminho. É um serviço externo e opcional: se não responder, quem chama recebe null e segue em linha reta
// (o Despacho não pode parar por causa dele). Só coordenadas saem daqui, sem nome de ninguém.
//
// DESPACHO_OSRM: endereço do servidor (padrão: o servidor público de demonstração, que aguenta o uso de uma
// campanha mas não é para carga de produção) ou "off" para desligar.

const base = () => (process.env.DESPACHO_OSRM || 'https://router.project-osrm.org').replace(/\/$/, '');
const ligado = () => process.env.DESPACHO_OSRM !== 'off';
const MAX_MATRIZ = 100; // limite do servidor público por pedido
const coords = (pontos) => pontos.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');

async function pedir(caminho) {
  try {
    const r = await fetch(base() + caminho, { headers: { 'User-Agent': 'despacho/0.1' }, signal: AbortSignal.timeout(12_000) });
    if (!r.ok) return null;
    const j = await r.json();
    return j.code === 'Ok' ? j : null;
  } catch {
    return null;
  }
}

/** Tempo (segundos) e distância (metros) de carro entre todos os pontos. null se o serviço não respondeu. */
export async function matriz(pontos) {
  if (!ligado() || pontos.length < 2 || pontos.length > MAX_MATRIZ) return null;
  const j = await pedir(`/table/v1/driving/${coords(pontos)}?annotations=duration,distance`);
  if (!j?.durations || j.durations.length !== pontos.length) return null;
  // par sem caminho (ponto fora da malha) vem null: vira um custo alto, para não quebrar a conta
  const limpar = (m) => m.map((l) => l.map((v) => (v == null ? 9e6 : v)));
  return { segundos: limpar(j.durations), metros: limpar(j.distances ?? j.durations) };
}

/** Caminho por ruas passando pelos pontos na ordem dada. null se o serviço não respondeu. */
export async function trajeto(pontos) {
  if (!ligado() || pontos.length < 2 || pontos.length > MAX_MATRIZ) return null;
  const j = await pedir(`/route/v1/driving/${coords(pontos)}?overview=simplified&geometries=geojson&continue_straight=false`);
  const r = j?.routes?.[0];
  if (!r?.geometry?.coordinates?.length) return null;
  return {
    linha: r.geometry.coordinates.map(([lng, lat]) => [Math.round(lat * 1e5) / 1e5, Math.round(lng * 1e5) / 1e5]),
    metros: Math.round(r.distance),
    segundos: Math.round(r.duration),
    // segundos de cada trecho, de um ponto ao seguinte: serve para prever a chegada em cada parada
    pernas: (r.legs ?? []).map((l) => Math.round(l.duration)),
  };
}
