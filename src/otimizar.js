// Ordem das paradas e divisão em rotas. Funções puras: recebem os pontos e, quando houver, a matriz de custos
// (tempo de carro entre os pontos, vinda do serviço de ruas). Sem matriz, o custo é a distância em linha reta.
// Paradas sem coordenada vão para o fim, na ordem em que vieram.

const RAIO_KM = 6371;
// Rua não é linha reta: fator usado só para estimar os quilômetros quando não há trajeto por ruas.
const FATOR_RUA = 1.35;

export function distanciaKm(a, b) {
  const rad = (g) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * RAIO_KM * Math.asin(Math.sqrt(h));
}

const temPonto = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng);

/** Quilômetros estimados (por rua) de uma ordem já definida, em linha reta. Paradas sem coordenada não contam. */
export function estimarKm(paradasEmOrdem, partida = null) {
  let total = 0, anterior = temPonto(partida) ? partida : null;
  for (const p of paradasEmOrdem.filter(temPonto)) {
    if (anterior) total += distanciaKm(anterior, p);
    anterior = p;
  }
  return Math.round(total * FATOR_RUA * 10) / 10;
}

/**
 * Os pontos na ordem em que a matriz de custos tem de ser pedida: a partida (se houver) e depois as paradas com
 * coordenada. Quem pede a matriz ao serviço de ruas usa esta lista; `otimizar` e `dividir` esperam essa ordem.
 */
export function pontosDaMatriz(paradas, partida = null) {
  return [...(temPonto(partida) ? [partida] : []), ...paradas.filter(temPonto)];
}

function matrizReta(pontos) {
  return pontos.map((a) => pontos.map((b) => distanciaKm(a, b) * 1000));
}
const custoDoCaminho = (custo, ordem, inicio) => {
  let total = 0, anterior = inicio;
  for (const i of ordem) { if (anterior != null) total += custo[anterior][i]; anterior = i; }
  return total;
};

/**
 * Melhor ordem para visitar os nós (índices da matriz), saindo de `inicio` (índice ou null) e sem voltar.
 * Vizinho mais próximo para montar; depois tenta inverter trechos e mudar um nó de lugar enquanto encurtar.
 * O custo é recalculado inteiro a cada tentativa porque a matriz pode ser assimétrica (mão de rua).
 */
export function melhorOrdem(nos, custo, inicio = null) {
  const resto = [...nos];
  let ordem = [], atual = inicio;
  while (resto.length) {
    let melhor = 0;
    if (atual != null) { let menor = Infinity; resto.forEach((n, i) => { if (custo[atual][n] < menor) { menor = custo[atual][n]; melhor = i; } }); }
    atual = resto.splice(melhor, 1)[0];
    ordem.push(atual);
  }
  let total = custoDoCaminho(custo, ordem, inicio);
  for (let volta = 0, mudou = ordem.length > 2; mudou && volta < 60; volta++) {
    mudou = false;
    for (let i = 0; i < ordem.length - 1; i++) for (let j = i + 1; j < ordem.length; j++) {
      const t = [...ordem.slice(0, i), ...ordem.slice(i, j + 1).reverse(), ...ordem.slice(j + 1)];
      const c = custoDoCaminho(custo, t, inicio);
      if (c + 1e-9 < total) { ordem = t; total = c; mudou = true; }
    }
    for (let i = 0; i < ordem.length; i++) for (let j = 0; j < ordem.length; j++) {
      if (i === j) continue;
      const t = [...ordem];
      t.splice(j, 0, t.splice(i, 1)[0]);
      const c = custoDoCaminho(custo, t, inicio);
      if (c + 1e-9 < total) { ordem = t; total = c; mudou = true; }
    }
  }
  return { ordem, custo: total };
}

function preparar(paradas, partida, matriz) {
  const pontos = pontosDaMatriz(paradas, partida);
  const custo = matriz?.length === pontos.length ? matriz : matrizReta(pontos);
  const inicio = temPonto(partida) ? 0 : null;
  const comPonto = paradas.filter(temPonto);
  return { custo, inicio, comPonto, deslocamento: inicio == null ? 0 : 1, semPonto: paradas.filter((p) => !temPonto(p)) };
}

/**
 * @param paradas  [{ id, lat, lng }]
 * @param partida  { lat, lng } de onde a rota sai (opcional)
 * @param matriz   custos entre os pontos de `pontosDaMatriz(paradas, partida)` (opcional)
 * @returns { ordem: [id...], km, semPonto: [id...] }  km = estimativa em linha reta, sem a volta
 */
export function otimizar(paradas, partida = null, matriz = null) {
  const { custo, inicio, comPonto, deslocamento, semPonto } = preparar(paradas, partida, matriz);
  const { ordem } = melhorOrdem(comPonto.map((_, i) => i + deslocamento), custo, inicio);
  const emOrdem = ordem.map((i) => comPonto[i - deslocamento]);
  return { ordem: [...emOrdem, ...semPonto].map((p) => p.id), km: estimarKm(emOrdem, partida), semPonto: semPonto.map((p) => p.id) };
}

/**
 * Divide as paradas em rotas de até `max` de carga (entregas), por região.
 * Tenta dois jeitos de agrupar e fica com o de menor custo total:
 *   - varredura: gira em volta da partida como um ponteiro de relógio e vai enchendo cada rota (cada rota vira uma
 *     fatia da cidade); experimenta começar o giro em cada parada;
 *   - corte: faz um percurso único por todas as paradas e corta em pedaços.
 * As rotas saem equilibradas: em vez de encher até o limite e deixar uma rota pequena no fim, mira a média.
 * Um local com mais carga que o limite vira uma rota só dele.
 *
 * @param paradas [{ id, lat, lng, carga }]
 * @returns { grupos: [[id...]] (cada grupo já na ordem de visita), semPonto: [id...] }
 */
export function dividir(paradas, partida, max, matriz = null) {
  const { custo, inicio, comPonto, deslocamento, semPonto } = preparar(paradas, partida, matriz);
  if (!comPonto.length) return { grupos: [], semPonto: semPonto.map((p) => p.id) };
  const nos = comPonto.map((_, i) => i + deslocamento);
  const carga = (n) => comPonto[n - deslocamento].carga ?? 1;
  const total = nos.reduce((s, n) => s + carga(n), 0);
  const k = Math.max(1, Math.ceil(total / max));

  const cortar = (sequencia) => {
    const grupos = [];
    let atual = [], soma = 0, restante = total, faltam = k;
    for (const n of sequencia) {
      const c = carga(n), alvo = restante / faltam;
      // fecha a rota quando o próximo local estoura o limite ou afasta mais da média do que aproxima
      if (atual.length && (soma + c > max || (soma >= alvo * 0.7 && soma + c - alvo > alvo - soma))) {
        grupos.push(atual); restante -= soma; faltam = Math.max(1, faltam - 1); atual = []; soma = 0;
      }
      atual.push(n); soma += c;
    }
    if (atual.length) grupos.push(atual);
    return grupos;
  };
  const avaliar = (grupos) => {
    const prontos = grupos.map((g) => melhorOrdem(g, custo, inicio));
    return { grupos: prontos.map((p) => p.ordem), custo: prontos.reduce((s, p) => s + p.custo, 0) };
  };

  const candidatos = [cortar(melhorOrdem(nos, custo, inicio).ordem)];
  if (k > 1) {
    const centro = temPonto(partida) ? partida : { lat: comPonto.reduce((s, p) => s + p.lat, 0) / comPonto.length, lng: comPonto.reduce((s, p) => s + p.lng, 0) / comPonto.length };
    const escala = Math.cos((centro.lat * Math.PI) / 180);
    const giro = [...nos].sort((a, b) => {
      const pa = comPonto[a - deslocamento], pb = comPonto[b - deslocamento];
      return Math.atan2(pa.lat - centro.lat, (pa.lng - centro.lng) * escala) - Math.atan2(pb.lat - centro.lat, (pb.lng - centro.lng) * escala);
    });
    for (let s = 0; s < giro.length; s++) candidatos.push(cortar([...giro.slice(s), ...giro.slice(0, s)]));
  }
  let melhor = null;
  for (const c of candidatos) { const a = avaliar(c); if (!melhor || a.custo < melhor.custo) melhor = a; }
  const finais = k > 1 ? trocarEntreRotas(melhor.grupos, custo, inicio, carga, max) : melhor.grupos;
  return { grupos: finais.map((g) => g.map((n) => comPonto[n - deslocamento].id)), semPonto: semPonto.map((p) => p.id) };
}

/**
 * Acerto fino depois da divisão: passa uma parada de uma rota para outra (na melhor posição) sempre que isso
 * encurta o custo total e cabe na carga da rota que recebe. Repete até não haver mais ganho. É o que tira da rota
 * a parada que ficou "do outro lado" só porque o corte passou ali.
 */
function trocarEntreRotas(grupos, custo, inicio, carga, max) {
  const rotas = grupos.map((nos) => ({ nos, custo: custoDoCaminho(custo, nos, inicio), carga: nos.reduce((s, n) => s + carga(n), 0) }));
  const inserir = (nos, n) => {
    let melhor = null;
    for (let pos = 0; pos <= nos.length; pos++) {
      const t = [...nos.slice(0, pos), n, ...nos.slice(pos)], c = custoDoCaminho(custo, t, inicio);
      if (!melhor || c < melhor.custo) melhor = { nos: t, custo: c };
    }
    return melhor;
  };
  for (let volta = 0, mudou = true; mudou && volta < 50; volta++) {
    mudou = false;
    for (const a of rotas) for (const n of [...a.nos]) {
      const sem = a.nos.filter((x) => x !== n), custoSem = custoDoCaminho(custo, sem, inicio);
      let escolha = null;
      for (const b of rotas) {
        if (b === a || !b.nos.length || b.carga + carga(n) > max) continue;
        const ins = inserir(b.nos, n), ganho = a.custo + b.custo - (custoSem + ins.custo);
        if (ganho > 1e-6 && (!escolha || ganho > escolha.ganho)) escolha = { b, ins, ganho };
      }
      if (!escolha) continue;
      Object.assign(a, { nos: sem, custo: custoSem, carga: a.carga - carga(n) });
      Object.assign(escolha.b, { nos: escolha.ins.nos, custo: escolha.ins.custo, carga: escolha.b.carga + carga(n) });
      mudou = true;
    }
  }
  return rotas.filter((r) => r.nos.length).map((r) => melhorOrdem(r.nos, custo, inicio).ordem);
}
