// Regras do Despacho. Toda função recebe `q` (consulta já dentro da transação da conta).
import { chave, lerCoordenada } from './texto.js';
import { otimizar, dividir, estimarKm, pontosDaMatriz, distanciaKm, encaixar, SEGUNDOS_POR_METRO } from './otimizar.js';
import * as ruas from './ruas.js';

export class Recusa extends Error {
  constructor(mensagem, status = 400) { super(mensagem); this.status = status; }
}
const exigir = (cond, mensagem, status = 400) => { if (!cond) throw new Recusa(mensagem, status); };

export const DESFECHOS = {
  entregue: 'Entregue',
  ausente: 'Ausente',
  local_fechado: 'Local fechado',
  mudou_endereco: 'Mudou de endereço',
  nao_atende_mais: 'Não atende mais',
  recusou: 'Recusou',
};

// ── Locais e destinatários ──────────────────────────────────────────────────

export async function garantirLocal(q, nome, extra = {}) {
  const k = chave(nome);
  exigir(k, 'Local sem nome.');
  const existente = await q.um('SELECT id FROM locais WHERE chave = $1', [k]);
  if (existente) return existente.id;
  const lat = Number.isFinite(extra.lat) ? extra.lat : null, lng = Number.isFinite(extra.lng) ? extra.lng : null;
  const novo = await q.um(
    'INSERT INTO locais (nome, chave, endereco, cidade, lat, lng) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
    [nome.trim(), k, extra.endereco ?? '', extra.cidade ?? '', lat != null && lng != null ? lat : null, lat != null && lng != null ? lng : null],
  );
  return novo.id;
}

/** Acha o destinatário pelo documento (CRM) ou, sem documento, pelo nome. Cria se não existir. */
export async function garantirDestinatario(q, { nome, documento = '', telefone = '' }) {
  const k = chave(nome);
  exigir(k, 'Destinatário sem nome.');
  const doc = String(documento).trim();
  let d = doc ? await q.um('SELECT id, documento FROM destinatarios WHERE documento = $1', [doc]) : null;
  if (!d) {
    const mesmos = await q('SELECT id, documento FROM destinatarios WHERE chave = $1 ORDER BY id', [k]);
    // mesmo nome com outro documento é outra pessoa (homônimo)
    d = mesmos.find((m) => !doc || !m.documento) ?? null;
    if (d && doc && !d.documento) await q('UPDATE destinatarios SET documento = $1 WHERE id = $2', [doc, d.id]);
  }
  if (d) {
    if (String(telefone).trim()) await q("UPDATE destinatarios SET telefone = $1 WHERE id = $2 AND telefone = ''", [String(telefone).trim().slice(0, 30), d.id]);
    return { id: d.id, novo: false };
  }
  const novo = await q.um('INSERT INTO destinatarios (nome, chave, documento, telefone) VALUES ($1, $2, $3, $4) RETURNING id', [nome.trim(), k, doc, telefone]);
  return { id: novo.id, novo: true };
}

async function garantirEndereco(q, destinatarioId, localId, complemento = '') {
  const e = await q.um('SELECT id, estado FROM enderecos WHERE destinatario_id = $1 AND local_id = $2', [destinatarioId, localId]);
  if (e) {
    if (complemento) await q("UPDATE enderecos SET complemento = $1 WHERE id = $2 AND complemento = ''", [complemento, e.id]);
    return e;
  }
  return q.um('INSERT INTO enderecos (destinatario_id, local_id, complemento) VALUES ($1, $2, $3) RETURNING id, estado', [destinatarioId, localId, complemento]);
}

// ── Importação da lista ─────────────────────────────────────────────────────

/**
 * Cada linha: nome (obrigatório), documento, telefone, local, complemento, endereco, bairro, cidade, lat, lng,
 * posicao, pontos, origem, observacao, quantidade, descricao. `local` aceita alternativas separadas por " | ",
 * cada uma com complemento opcional depois de " :: " (a primeira vira o local da entrega).
 * Planilha simples, sem a coluna `local`: o endereço escrito vira o local. É o pedido de agora, com o endereço
 * dado por quem pediu, e por isso já entra confirmado (pronto para sair assim que tiver ponto no mapa).
 * Sem local na linha, vale o melhor endereço que o destinatário já tem no cadastro: é assim que a lista de um
 * ano aproveita os endereços do ano anterior.
 * Coordenada na planilha (ver lerCoordenada) é o ponto exato do local e vale mais que o que o cadastro tinha: quem
 * gerou a planilha conferiu. Dentro da mesma planilha, o primeiro ponto de um local vale; um segundo ponto a mais de
 * 50 m para o mesmo local é contado como conflito e ignorado.
 */
export async function importarLista(q, operacaoId, linhas) {
  const op = await q.um('SELECT id FROM operacoes WHERE id = $1', [operacaoId]);
  exigir(op, 'Operação não encontrada.', 404);
  const r = { linhas: linhas.length, entregas: 0, ja_estavam: 0, destinatarios_novos: 0, locais_novos: 0, sem_local: 0, com_endereco_do_cadastro: 0, pelo_endereco: 0, ignoradas: 0,
    com_ponto: 0, coordenada_invalida: [], coordenada_conflito: [], coordenada_sem_local: 0 };
  const pontosDaPlanilha = new Map(); // local → ponto que esta planilha deu
  /** Grava o ponto exato da planilha no local (novo ou já cadastrado). */
  async function fixarPonto(localId, p, nome) {
    const antes = pontosDaPlanilha.get(localId);
    if (antes) { if (distanciaKm(antes, p) > 0.05) r.coordenada_conflito.push(nome); return; }
    pontosDaPlanilha.set(localId, p);
    await q('UPDATE locais SET lat = $1, lng = $2, ponto_aproximado = false WHERE id = $3', [p.lat, p.lng, localId]);
  }
  const locaisAntes = (await q.um('SELECT count(*) AS n FROM locais')).n;
  const inteiro = (v) => { const n = parseInt(String(v ?? '').replace(/\D/g, ''), 10); return Number.isFinite(n) ? n : null; };

  for (const l of linhas) {
    const nome = (l.nome ?? l.medico ?? l.destinatario ?? '').trim();
    if (!chave(nome)) { r.ignoradas++; continue; }
    const d = await garantirDestinatario(q, { nome, documento: l.documento ?? l.crm ?? '', telefone: l.telefone ?? l.celular ?? l.whatsapp ?? '' });
    if (d.novo) r.destinatarios_novos++;
    if (await q.um('SELECT 1 FROM entregas WHERE operacao_id = $1 AND destinatario_id = $2', [operacaoId, d.id])) { r.ja_estavam++; continue; }

    let localId = null, complemento = '';
    const lida = lerCoordenada(l);
    if (lida?.invalida) r.coordenada_invalida.push(nome);
    const ponto = lida && !lida.invalida ? lida : {};
    const opcoes = String(l.local ?? '').split('|').map((s) => s.trim()).filter(Boolean);
    const escrito = [l.endereco, l.bairro].map((s) => String(s ?? '').trim()).filter(Boolean).join(', ');
    if (!opcoes.length && chave(escrito)) {
      // planilha simples: o endereço escrito é o local, e já vale como confirmado
      localId = await garantirLocal(q, escrito.slice(0, 200), { endereco: escrito.slice(0, 200), cidade: l.cidade ?? '', ...ponto });
      complemento = l.complemento ?? '';
      const e = await garantirEndereco(q, d.id, localId, complemento);
      await q("UPDATE enderecos SET estado = 'confirmado', confirmado_em = now() WHERE id = $1", [e.id]);
      r.pelo_endereco++;
    }
    if (!opcoes.length && !chave(escrito) && ponto.lat != null) {
      // só a coordenada: o local é o próprio ponto (quem estiver no mesmo ponto vira a mesma parada)
      const nomePonto = `Ponto ${ponto.lat.toFixed(5)}, ${ponto.lng.toFixed(5)}`;
      localId = await garantirLocal(q, nomePonto, { cidade: l.cidade ?? '', ...ponto });
      complemento = l.complemento ?? '';
      const e = await garantirEndereco(q, d.id, localId, complemento);
      await q("UPDATE enderecos SET estado = 'confirmado', confirmado_em = now() WHERE id = $1", [e.id]);
    }
    const localDaLinha = localId != null || opcoes.length > 0;
    for (const [i, opcao] of opcoes.entries()) {
      const [nomeLocal, comp = ''] = opcao.split('::').map((s) => s.trim());
      if (!chave(nomeLocal)) continue;
      const id = await garantirLocal(q, nomeLocal, i === 0 ? { endereco: l.endereco ?? '', cidade: l.cidade ?? '', ...ponto } : {});
      const compl = i === 0 ? (comp || (l.complemento ?? '')) : comp;
      await garantirEndereco(q, d.id, id, compl);
      if (localId == null) { localId = id; complemento = compl; }
    }
    if (localId == null) {
      const melhor = await q.um(
        "SELECT local_id, complemento FROM enderecos WHERE destinatario_id = $1 AND estado <> 'falhou' ORDER BY (estado = 'confirmado') DESC, confirmado_em DESC NULLS LAST, id LIMIT 1",
        [d.id],
      );
      if (melhor) { localId = melhor.local_id; complemento = melhor.complemento; r.com_endereco_do_cadastro++; }
      else r.sem_local++;
    }
    if (ponto.lat != null) {
      if (localId != null && localDaLinha) { await fixarPonto(localId, ponto, nome); r.com_ponto++; } else r.coordenada_sem_local++;
    }
    await q(
      `INSERT INTO entregas (operacao_id, destinatario_id, local_id, complemento, descricao, quantidade, posicao, pontos, origem, observacao)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [operacaoId, d.id, localId, complemento, l.descricao ?? '', inteiro(l.quantidade) || 1, inteiro(l.posicao), inteiro(l.pontos ?? l.exames), l.origem ?? '', l.observacao ?? ''],
    );
    r.entregas++;
  }
  r.locais_novos = (await q.um('SELECT count(*) AS n FROM locais')).n - locaisAntes;
  return r;
}

/**
 * Os locais da operação que ainda não têm ponto no mapa e têm entrega esperando. Só os que têm endereço escrito
 * são procurados: buscar um prédio só pelo nome ("San Pietro") acha qualquer coisa com esse nome.
 */
export async function locaisParaProcurar(q, operacaoId) {
  exigir(await q.um('SELECT 1 FROM operacoes WHERE id = $1', [operacaoId]), 'Operação não encontrada.', 404);
  const todos = await q(
    `SELECT DISTINCT l.id, l.nome, l.endereco, l.cidade FROM entregas e JOIN locais l ON l.id = e.local_id
      WHERE e.operacao_id = $1 AND e.estado = 'pendente' AND l.lat IS NULL ORDER BY l.id`, [operacaoId]);
  const partida = await q.um('SELECT lat, lng, cidade FROM locais WHERE partida AND lat IS NOT NULL LIMIT 1');
  return { locais: todos.filter((l) => l.endereco.trim()), sem: todos.filter((l) => !l.endereco.trim()).length, partida: partida ?? null };
}

/** Grava o ponto achado pela busca automática, sem passar por cima de um ponto que alguém marcou nesse meio tempo. */
export async function marcarPontoAchado(q, localId, p) {
  const nota = p.aproximado ? 'Ponto achado pela rua do endereço (busca automática). Não é a porta: confira ao chegar.' : 'Ponto achado pelo endereço (busca automática).';
  await q("UPDATE locais SET lat = $1, lng = $2, ponto_aproximado = $3, nota = CASE WHEN nota = '' THEN $4 ELSE nota END WHERE id = $5 AND lat IS NULL", [p.lat, p.lng, !!p.aproximado, nota, localId]);
}

// ── Consultas do painel ─────────────────────────────────────────────────────

const SELECAO_ENTREGA = `
  SELECT e.id, e.estado, e.desfecho, e.complemento, e.quantidade, e.descricao, e.posicao, e.pontos, e.origem, e.observacao,
         e.recebido_por, e.foto, e.assinatura, e.tentativas, e.entregue_em, e.rota_id, e.local_id, e.ref_externa,
         d.id AS destinatario_id, d.nome, d.documento, d.telefone, d.situacao,
         l.nome AS local_nome, l.endereco AS local_endereco, (l.lat IS NOT NULL) AS local_com_ponto,
         en.id AS endereco_id, en.estado AS endereco_estado
    FROM entregas e
    JOIN destinatarios d ON d.id = e.destinatario_id
    LEFT JOIN locais l ON l.id = e.local_id
    LEFT JOIN enderecos en ON en.destinatario_id = e.destinatario_id AND en.local_id = e.local_id`;

export async function listarEntregas(q, operacaoId, f = {}) {
  const onde = ['e.operacao_id = $1'], p = [operacaoId];
  if (f.estado) { p.push(f.estado); onde.push(`e.estado = $${p.length}`); }
  if (f.local) { p.push(Number(f.local)); onde.push(`e.local_id = $${p.length}`); }
  if (f.busca && chave(f.busca)) { p.push(`%${chave(f.busca)}%`); onde.push(`(d.chave LIKE $${p.length} OR l.chave LIKE $${p.length})`); }
  if (f.busca && String(f.busca).trim()) { const i = onde.findIndex((x) => x.includes('d.chave LIKE')); const bruto = `%${String(f.busca).trim().toUpperCase()}%`; p.push(bruto);
    // também pelo CRM e pelo endereço escrito do local
    if (i >= 0) onde[i] = onde[i].replace(/\)$/, ` OR upper(d.documento) LIKE $${p.length} OR upper(l.endereco) LIKE $${p.length})`); else onde.push(`(upper(d.documento) LIKE $${p.length} OR upper(l.endereco) LIKE $${p.length})`); }
  if (f.pendencia === 'sem_local') onde.push("e.estado = 'pendente' AND e.local_id IS NULL");
  // sem endereço = não tem como entrar numa rota: sem local, ou local sem ponto no mapa
  if (f.pendencia === 'sem_endereco') onde.push("e.estado = 'pendente' AND (e.local_id IS NULL OR l.lat IS NULL)");
  if (f.pendencia === 'mudou') onde.push("e.estado IN ('pendente', 'em_rota') AND e.desfecho = 'mudou_endereco'");
  if (f.pendencia === 'a_confirmar') onde.push("e.estado = 'pendente' AND e.local_id IS NOT NULL AND en.estado IS DISTINCT FROM 'confirmado'");
  if (f.pendencia === 'pronta') onde.push("e.estado = 'pendente' AND l.lat IS NOT NULL");
  if (f.pendencia === 'sem_ponto') onde.push("e.estado = 'pendente' AND e.local_id IS NOT NULL AND l.lat IS NULL");
  return q(`${SELECAO_ENTREGA} WHERE ${onde.join(' AND ')} ORDER BY e.posicao NULLS LAST, d.nome LIMIT 1000`, p);
}

export async function resumoOperacao(q, operacaoId) {
  const op = await q.um('SELECT id, nome, tipo, estado FROM operacoes WHERE id = $1', [operacaoId]);
  exigir(op, 'Operação não encontrada.', 404);
  const n = await q.um(
    `SELECT count(*) AS total,
            count(*) FILTER (WHERE e.estado = 'entregue') AS entregues,
            count(*) FILTER (WHERE e.estado = 'em_rota') AS em_rota,
            count(*) FILTER (WHERE e.estado = 'falhou') AS falharam,
            count(*) FILTER (WHERE e.estado = 'cancelada') AS canceladas,
            count(*) FILTER (WHERE e.estado = 'pendente') AS pendentes,
            count(*) FILTER (WHERE e.estado = 'pendente' AND e.local_id IS NULL) AS sem_local,
            count(*) FILTER (WHERE e.estado = 'pendente' AND e.local_id IS NOT NULL AND en.estado IS DISTINCT FROM 'confirmado') AS a_confirmar,
            count(*) FILTER (WHERE e.estado = 'pendente' AND l.lat IS NOT NULL) AS prontas,
            count(*) FILTER (WHERE e.estado = 'pendente' AND e.tentativas > 0) AS com_tentativa,
            coalesce(sum(e.quantidade) FILTER (WHERE e.estado NOT IN ('cancelada', 'falhou')), 0) AS volumes
       FROM entregas e
       LEFT JOIN locais l ON l.id = e.local_id
       LEFT JOIN enderecos en ON en.destinatario_id = e.destinatario_id AND en.local_id = e.local_id
      WHERE e.operacao_id = $1`, [operacaoId]);
  const locais = await q.um(
    `SELECT count(DISTINCT l.id) AS com_pendencia,
            count(DISTINCT l.id) FILTER (WHERE l.lat IS NULL) AS sem_ponto
       FROM entregas e JOIN locais l ON l.id = e.local_id
      WHERE e.operacao_id = $1 AND e.estado IN ('pendente', 'em_rota')`, [operacaoId]);
  const rotas = await q.um("SELECT count(*) AS total, count(*) FILTER (WHERE estado <> 'concluida') AS abertas FROM rotas WHERE operacao_id = $1", [operacaoId]);
  return { operacao: op, entregas: n, locais, rotas };
}

/** Locais com o que há para entregar em cada um, nesta operação. */
export async function listarLocais(q, operacaoId) {
  return q(
    `SELECT l.id, l.nome, l.endereco, l.cidade, l.lat, l.lng, l.observacao, l.nota, l.partida, l.ponto_aproximado, l.horarios, l.favorito,
            count(e.id) FILTER (WHERE e.estado = 'pendente') AS pendentes,
            count(e.id) FILTER (WHERE e.estado = 'pendente' AND l.lat IS NOT NULL) AS prontas,
            count(e.id) FILTER (WHERE e.estado = 'pendente' AND en.estado IS DISTINCT FROM 'confirmado') AS a_confirmar,
            count(e.id) FILTER (WHERE e.estado = 'em_rota') AS em_rota,
            count(e.id) FILTER (WHERE e.estado = 'entregue') AS entregues
       FROM locais l
       LEFT JOIN entregas e ON e.local_id = l.id AND e.operacao_id = $1
       LEFT JOIN enderecos en ON en.destinatario_id = e.destinatario_id AND en.local_id = e.local_id
      GROUP BY l.id
      ORDER BY l.partida DESC, count(e.id) FILTER (WHERE e.estado = 'pendente') DESC, l.nome`, [operacaoId ?? 0]);
}

/** Períodos em que o local recebe: até dois, em minutos desde a meia-noite, em ordem e sem se sobrepor. */
function lerHorarios(v) {
  if (v == null || v === '') return [];
  exigir(Array.isArray(v) && v.length <= 2, 'Informe até dois períodos de recebimento.');
  const h = v.map((par) => {
    exigir(Array.isArray(par) && par.length === 2, 'Horário de recebimento inválido.');
    const [a, b] = par.map(Number);
    exigir(Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b <= 1440 && a < b, 'Horário de recebimento inválido: o fim precisa ser depois do começo.');
    return [a, b];
  }).sort((x, y) => x[0] - y[0]);
  exigir(h.length < 2 || h[0][1] <= h[1][0], 'Os dois períodos de recebimento se sobrepõem.');
  return h;
}
const emSegundos = (horarios) => (Array.isArray(horarios) ? horarios.map(([a, b]) => [a * 60, b * 60]) : []);

export async function salvarLocal(q, id, d) {
  const atual = id ? await q.um('SELECT * FROM locais WHERE id = $1', [id]) : null;
  exigir(!id || atual, 'Local não encontrado.', 404);
  const nome = String(d.nome ?? atual?.nome ?? '').trim();
  exigir(chave(nome), 'Informe o nome do local.');
  const outro = await q.um('SELECT id FROM locais WHERE chave = $1 AND id <> $2', [chave(nome), id ?? 0]);
  exigir(!outro, 'Já existe um local com esse nome.', 409);
  const num = (v, antigo) => (v === undefined ? antigo ?? null : v === null || v === '' ? null : Number(v));
  const lat = num(d.lat, atual?.lat), lng = num(d.lng, atual?.lng);
  exigir((lat == null) === (lng == null), 'Informe latitude e longitude juntas.');
  exigir(lat == null || (Math.abs(lat) <= 90 && Math.abs(lng) <= 180), 'Coordenada inválida.');
  const campos = [nome, chave(nome), d.endereco ?? atual?.endereco ?? '', d.cidade ?? atual?.cidade ?? '', lat, lng, d.observacao ?? atual?.observacao ?? '', String(d.nota ?? atual?.nota ?? '').slice(0, 600)];
  if (d.partida === true) await q('UPDATE locais SET partida = false WHERE partida');
  const partida = d.partida === undefined ? atual?.partida ?? false : !!d.partida;
  // sem ponto não há o que ser aproximado
  const aproximado = lat == null ? false : d.ponto_aproximado === undefined ? atual?.ponto_aproximado ?? false : !!d.ponto_aproximado;
  const horarios = JSON.stringify(d.horarios === undefined ? atual?.horarios ?? [] : lerHorarios(d.horarios));
  const favorito = d.favorito === undefined ? atual?.favorito ?? false : !!d.favorito;
  if (id) {
    await q('UPDATE locais SET nome=$1, chave=$2, endereco=$3, cidade=$4, lat=$5, lng=$6, observacao=$7, nota=$8, partida=$9, ponto_aproximado=$10, horarios=$11, favorito=$12 WHERE id=$13', [...campos, partida, aproximado, horarios, favorito, id]);
    return id;
  }
  return (await q.um('INSERT INTO locais (nome, chave, endereco, cidade, lat, lng, observacao, nota, partida, ponto_aproximado, horarios, favorito) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id', [...campos, partida, aproximado, horarios, favorito])).id;
}

/** Junta o local `origem` no `destino` (o mesmo prédio cadastrado com dois nomes). */
export async function unirLocais(q, origemId, destinoId) {
  exigir(origemId !== destinoId, 'Escolha dois locais diferentes.');
  const [a, b] = await Promise.all([q.um('SELECT id FROM locais WHERE id = $1', [origemId]), q.um('SELECT id FROM locais WHERE id = $1', [destinoId])]);
  exigir(a && b, 'Local não encontrado.', 404);
  exigir(!(await q.um('SELECT 1 FROM paradas WHERE local_id = $1 LIMIT 1', [origemId])), 'Esse local está numa rota. Desfaça a rota antes de juntar.', 409);
  // endereço que já existe no destino fica; o da origem some
  await q('DELETE FROM enderecos x USING enderecos y WHERE x.local_id = $1 AND y.local_id = $2 AND y.destinatario_id = x.destinatario_id', [origemId, destinoId]);
  await q('UPDATE enderecos SET local_id = $2 WHERE local_id = $1', [origemId, destinoId]);
  await q('UPDATE entregas SET local_id = $2 WHERE local_id = $1', [origemId, destinoId]);
  await q('DELETE FROM locais WHERE id = $1', [origemId]);
}

/** Confirma, de uma vez, o endereço de todo mundo que tem entrega pendente naquele local. */
export async function confirmarLocal(q, localId, operacaoId) {
  return q.contar(
    `UPDATE enderecos en SET estado = 'confirmado', confirmado_em = now()
      WHERE en.local_id = $1 AND en.estado <> 'confirmado'
        AND EXISTS (SELECT 1 FROM entregas e WHERE e.operacao_id = $2 AND e.local_id = en.local_id
                       AND e.destinatario_id = en.destinatario_id AND e.estado = 'pendente')`, [localId, operacaoId]);
}

// ── Mudanças numa entrega ───────────────────────────────────────────────────

async function evento(q, entregaId, tipo, detalhe, autor, rotaId = null) {
  await q('INSERT INTO eventos (entrega_id, rota_id, tipo, detalhe, autor) VALUES ($1, $2, $3, $4, $5)', [entregaId, rotaId, tipo, JSON.stringify(detalhe ?? {}), autor ?? '']);
}

export async function detalheEntrega(q, id) {
  const e = await q.um(`${SELECAO_ENTREGA} WHERE e.id = $1`, [id]);
  exigir(e, 'Entrega não encontrada.', 404);
  e.enderecos = await q(
    `SELECT en.id, en.local_id, en.complemento, en.estado, en.confirmado_em, l.nome AS local_nome
       FROM enderecos en JOIN locais l ON l.id = en.local_id WHERE en.destinatario_id = $1 ORDER BY (en.estado = 'confirmado') DESC, l.nome`, [e.destinatario_id]);
  e.eventos = await q('SELECT tipo, detalhe, autor, em FROM eventos WHERE entrega_id = $1 ORDER BY em DESC LIMIT 30', [id]);
  return e;
}

/** Texto que parece endereço de rua (tem número ou começa por rua, avenida...), e não só nome de prédio. */
export const pareceEndereco = (t) => /\d/.test(t) || /^(rua|r\.|av\.?|avenida|travessa|tv\.?|pra[çc]a|rodovia|alameda|estrada)\s/i.test(String(t).trim());

/**
 * Painel: troca local, complemento, quantidade, observação; confirma o endereço; cancela ou reabre.
 * Devolve { procurar: true } quando o local escrito é um endereço novo sem ponto (o servidor manda procurar no mapa).
 */
export async function editarEntrega(q, id, d, autor = 'painel') {
  const e = await q.um('SELECT * FROM entregas WHERE id = $1', [id]);
  exigir(e, 'Entrega não encontrada.', 404);
  let procurar = false;
  // Escolhido na busca de endereço do painel: o local nasce (ou é achado pelo nome) já com o ponto no mapa.
  if (d.novo_local && typeof d.novo_local === 'object') {
    const n = d.novo_local, nome = String(n.nome || n.endereco || '').trim().slice(0, 200);
    exigir(nome, 'Informe o endereço.');
    const lat = Number(n.lat), lng = Number(n.lng), comPonto = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    const localId = await garantirLocal(q, nome, { endereco: String(n.endereco ?? '').slice(0, 300), cidade: String(n.cidade ?? '').slice(0, 100), ...(comPonto ? { lat, lng } : {}) });
    if (comPonto) await q('UPDATE locais SET lat = $1, lng = $2, ponto_aproximado = $3 WHERE id = $4 AND lat IS NULL', [lat, lng, !!n.aproximado, localId]);
    await q("UPDATE locais SET endereco = $1 WHERE id = $2 AND endereco = ''", [String(n.endereco ?? ''), localId]);
    d = { ...d, local_id: localId, local_nome: undefined };
  }
  if (d.local_id !== undefined || d.local_nome) {
    exigir(e.estado === 'pendente', 'Só dá para trocar o local de uma entrega pendente.', 409);
    // Escrito na hora ("Rua Montevidéu, 720"): o próprio texto vira o endereço do local, para a busca achar o ponto.
    const nomeLocal = String(d.local_nome ?? '').trim();
    const localId = nomeLocal ? await garantirLocal(q, nomeLocal, pareceEndereco(nomeLocal) ? { endereco: nomeLocal } : {}) : d.local_id == null ? null : Number(d.local_id);
    if (nomeLocal && localId != null && pareceEndereco(nomeLocal)) await q("UPDATE locais SET endereco = $1 WHERE id = $2 AND endereco = ''", [nomeLocal, localId]);
    if (localId != null && d.favoritar) await q('UPDATE locais SET favorito = true WHERE id = $1', [localId]);
    if (localId != null) procurar = !!(await q.um("SELECT 1 FROM locais WHERE id = $1 AND lat IS NULL AND endereco <> ''", [localId]));
    if (localId != null) {
      exigir(await q.um('SELECT 1 FROM locais WHERE id = $1', [localId]), 'Local não encontrado.', 404);
      await garantirEndereco(q, e.destinatario_id, localId, d.complemento ?? '');
    }
    await q('UPDATE entregas SET local_id = $1, complemento = $2 WHERE id = $3', [localId, d.complemento ?? '', id]);
    await evento(q, id, 'mudanca_local', { de: e.local_id, para: localId }, autor);
  } else if (d.complemento !== undefined) {
    await q('UPDATE entregas SET complemento = $1 WHERE id = $2', [String(d.complemento), id]);
  }
  if (d.confirmar_endereco) {
    const atual = await q.um('SELECT destinatario_id, local_id FROM entregas WHERE id = $1', [id]);
    exigir(atual.local_id, 'Defina o local antes de confirmar.');
    await q("UPDATE enderecos SET estado = 'confirmado', confirmado_em = now() WHERE destinatario_id = $1 AND local_id = $2", [atual.destinatario_id, atual.local_id]);
    await evento(q, id, 'confirmacao', {}, autor);
  }
  if (d.quantidade !== undefined) { exigir(Number(d.quantidade) > 0, 'Quantidade inválida.'); await q('UPDATE entregas SET quantidade = $1 WHERE id = $2', [Math.round(Number(d.quantidade)), id]); }
  if (d.observacao !== undefined) await q('UPDATE entregas SET observacao = $1 WHERE id = $2', [String(d.observacao).slice(0, 500), id]);
  if (d.estado === 'cancelada') {
    exigir(e.estado !== 'entregue', 'Entrega já feita não pode ser cancelada.', 409);
    await q("UPDATE entregas SET estado = 'cancelada', rota_id = NULL WHERE id = $1", [id]);
    await evento(q, id, 'cancelamento', {}, autor);
    if (e.rota_id) await fecharRotaSeAcabou(q, e.rota_id);
  }
  if (d.estado === 'pendente') {
    exigir(['cancelada', 'falhou', 'entregue'].includes(e.estado), 'Essa entrega já está pendente ou em rota.', 409);
    await q("UPDATE entregas SET estado = 'pendente', rota_id = NULL, desfecho = NULL, entregue_em = NULL WHERE id = $1", [id]);
    await evento(q, id, 'reabertura', { de: e.estado }, autor);
  }
  return { procurar, operacao_id: e.operacao_id };
}

/**
 * Registra o que aconteceu numa tentativa. É aqui que a rua corrige o cadastro:
 *   entregue          o endereço fica confirmado
 *   ausente/fechado   a entrega volta para a fila, no mesmo local
 *   mudou_endereco    aquele endereço fica marcado como falho e a entrega volta sem local
 *   nao_atende_mais   o destinatário sai das próximas listas
 */
export async function registrarDesfecho(q, entregaId, d, autor) {
  exigir(d.desfecho in DESFECHOS, 'Desfecho inválido.');
  const e = await q.um('SELECT * FROM entregas WHERE id = $1', [entregaId]);
  exigir(e, 'Entrega não encontrada.', 404);
  exigir(['em_rota', 'pendente'].includes(e.estado), 'Essa entrega já foi encerrada.', 409);
  const recebido = String(d.recebido_por ?? '').trim().slice(0, 120), obs = String(d.observacao ?? '').trim().slice(0, 500);
  exigir(d.desfecho !== 'entregue' || recebido, 'Informe quem recebeu.');
  const base = 'tentativas = tentativas + 1, desfecho = $2, observacao = CASE WHEN $3 = \'\' THEN observacao ELSE $3 END';
  if (d.desfecho === 'entregue') {
    await q(`UPDATE entregas SET ${base}, estado = 'entregue', entregue_em = now(), recebido_por = $4, foto = $5, assinatura = $6 WHERE id = $1`, [entregaId, d.desfecho, obs, recebido, d.foto ?? '', d.assinatura ?? '']);
    if (e.local_id) await q("UPDATE enderecos SET estado = 'confirmado', confirmado_em = now() WHERE destinatario_id = $1 AND local_id = $2", [e.destinatario_id, e.local_id]);
  } else if (d.desfecho === 'ausente' || d.desfecho === 'local_fechado') {
    await q(`UPDATE entregas SET ${base}, estado = 'pendente', rota_id = NULL WHERE id = $1`, [entregaId, d.desfecho, obs]);
  } else if (d.desfecho === 'mudou_endereco') {
    await q(`UPDATE entregas SET ${base}, estado = 'pendente', rota_id = NULL, local_id = NULL, complemento = '' WHERE id = $1`, [entregaId, d.desfecho, obs]);
    if (e.local_id) await q("UPDATE enderecos SET estado = 'falhou' WHERE destinatario_id = $1 AND local_id = $2", [e.destinatario_id, e.local_id]);
  } else {
    await q(`UPDATE entregas SET ${base}, estado = 'falhou' WHERE id = $1`, [entregaId, d.desfecho, obs]);
    if (d.desfecho === 'nao_atende_mais') await q("UPDATE destinatarios SET situacao = 'nao_atende' WHERE id = $1", [e.destinatario_id]);
  }
  // Onde o celular estava na hora do registro (só vem quando o entregador está compartilhando a localização).
  // Fica no histórico como parte do comprovante, com a distância até o ponto do local quando o ponto é certo.
  const pos = posicaoDoRegistro(d);
  let distancia = null;
  if (pos && e.local_id) {
    const l = await q.um('SELECT lat, lng, ponto_aproximado FROM locais WHERE id = $1', [e.local_id]);
    if (l?.lat != null && !l.ponto_aproximado) distancia = Math.round(distanciaKm(pos, l) * 1000);
  }
  await evento(q, entregaId, 'desfecho', { desfecho: d.desfecho, recebido_por: recebido, observacao: obs, local_id: e.local_id, ...(pos ? { posicao: pos, distancia_m: distancia } : {}) }, autor, e.rota_id);
  if (e.rota_id) await fecharRotaSeAcabou(q, e.rota_id);
}

/**
 * Mudou de endereço e quem estava lá disse para onde: a entrega segue direto para o lugar novo, sem esperar a
 * central. A ordem de preferência:
 *   1. o lugar novo já é uma parada desta rota          a entrega passa para essa parada
 *   2. o lugar novo já é parada de outra rota aberta    a entrega passa para aquela rota
 *   3. `incluir` e o lugar novo tem ponto no mapa       vira parada nova desta rota, encaixada entre as que faltam
 *                                                       onde menos alonga o caminho (as outras não mudam de ordem)
 *   4. senão                                            fica na fila, já com o local novo, para a próxima rota
 * Chamada logo depois de `registrarDesfecho(... 'mudou_endereco')`, que deixou a entrega pendente e sem local.
 * Devolve { destino: 'parada' | 'outra_rota' | 'nova_parada' | 'fila', ... } para o aviso de quem registrou.
 */
export async function encaminharMudanca(q, entregaId, rotaId, d, autor) {
  const e = await q.um('SELECT * FROM entregas WHERE id = $1', [entregaId]);
  exigir(e && e.estado === 'pendente' && e.desfecho === 'mudou_endereco', 'Essa entrega não está esperando endereço novo.', 409);
  const nome = String(d.local_nome ?? '').trim().slice(0, 200);
  let localId = d.local_id ? Number(d.local_id) : null;
  if (localId) exigir(await q.um('SELECT 1 FROM locais WHERE id = $1', [localId]), 'Local não encontrado.', 404);
  else if (nome) {
    localId = await garantirLocal(q, nome, pareceEndereco(nome) ? { endereco: nome } : {});
    if (pareceEndereco(nome)) await q("UPDATE locais SET endereco = $1 WHERE id = $2 AND endereco = ''", [nome, localId]);
  }
  if (!localId) return { destino: 'fila', sem_local: true };
  const local = await q.um('SELECT id, nome, lat, endereco FROM locais WHERE id = $1', [localId]);
  await garantirEndereco(q, e.destinatario_id, localId, '');
  await q('UPDATE entregas SET local_id = $1, complemento = $2 WHERE id = $3', [localId, '', entregaId]);
  await evento(q, entregaId, 'mudanca_local', { de: null, para: localId, pela_rua: true }, autor, rotaId);
  const procurar = local.lat == null && !!local.endereco;

  // 1 e 2: já existe uma parada ali, nesta rota (de preferência) ou em outra que ainda não terminou
  const ja = await q.um(
    `SELECT r.id, r.nome, r.estado,
            EXISTS (SELECT 1 FROM entregas x WHERE x.rota_id = r.id AND x.local_id = p.local_id AND x.estado = 'em_rota') AS aberta
       FROM paradas p JOIN rotas r ON r.id = p.rota_id
      WHERE p.local_id = $1 AND r.operacao_id = $2 AND (r.estado IN ('montando', 'liberada') OR r.id = $3)
      ORDER BY (r.id = $3) DESC, (r.estado = 'liberada') DESC, r.id LIMIT 1`, [localId, e.operacao_id, rotaId ?? 0]);
  if (ja) {
    await q("UPDATE entregas SET estado = 'em_rota', rota_id = $1 WHERE id = $2", [ja.id, entregaId]);
    await q("UPDATE rotas SET estado = 'liberada' WHERE id = $1 AND estado = 'concluida'", [ja.id]);
    // parada que já tinha sido feita volta a ter o que entregar: fica onde estava na ordem (rota fixa)
    return { destino: ja.id === rotaId ? 'parada' : 'outra_rota', rota_id: ja.id, rota_nome: ja.nome, local: local.nome };
  }

  // 3: parada nova nesta rota, encaixada entre as que faltam onde menos alonga o caminho
  if (d.incluir && rotaId && local.lat != null) {
    const rota = await q.um('SELECT operacao_id FROM rotas WHERE id = $1', [rotaId]);
    if (rota?.operacao_id === e.operacao_id) {
      await q("UPDATE entregas SET estado = 'em_rota', rota_id = $1 WHERE id = $2", [rotaId, entregaId]);
      await encaixarParada(q, rotaId, localId, { soEntreAsQueFaltam: true });
      await q("UPDATE rotas SET estado = 'liberada' WHERE id = $1 AND estado = 'concluida'", [rotaId]);
      await atualizarTrajeto(q, rotaId);
      return { destino: 'nova_parada', rota_id: rotaId, local: local.nome };
    }
  }
  // 4: fila, já no lugar novo (endereço escrito na hora ainda sem ponto: a busca no mapa roda depois)
  return { destino: 'fila', local: local.nome, procurar, sem_ponto: local.lat == null, operacao_id: e.operacao_id };
}

/**
 * Lugares para onde o destinatário pode ter ido, para o entregador escolher com um toque: os endereços que já se
 * conhecem dele e, com `busca`, os locais cujo nome ou endereço contém o texto. Cada um diz se já é parada desta
 * rota ou de outra rota aberta (é para lá que a entrega iria).
 */
export async function destinosDeMudanca(q, entregaId, rotaId, busca = '') {
  const e = await q.um('SELECT destinatario_id, operacao_id, local_id FROM entregas WHERE id = $1', [entregaId]);
  exigir(e, 'Entrega não encontrada.', 404);
  const termo = chave(busca);
  const linhas = await q(
    `SELECT l.id, l.nome, l.endereco, (l.lat IS NOT NULL) AS no_mapa,
            (en.id IS NOT NULL AND en.estado <> 'falhou') AS conhecido,
            (SELECT r.nome FROM paradas p JOIN rotas r ON r.id = p.rota_id
              WHERE p.local_id = l.id AND r.operacao_id = $2 AND (r.estado IN ('montando', 'liberada') OR r.id = $3)
              ORDER BY (r.id = $3) DESC, r.id LIMIT 1) AS rota_nome,
            EXISTS (SELECT 1 FROM paradas p WHERE p.local_id = l.id AND p.rota_id = $3) AS nesta_rota
       FROM locais l LEFT JOIN enderecos en ON en.local_id = l.id AND en.destinatario_id = $1
      WHERE l.id IS DISTINCT FROM $4 AND NOT l.partida
        AND (($5 = '' AND en.id IS NOT NULL AND en.estado <> 'falhou')
          OR ($5 <> '' AND (l.chave LIKE '%' || $5 || '%' OR lower(l.endereco) LIKE '%' || lower($6) || '%')))
      ORDER BY (en.id IS NOT NULL AND en.estado <> 'falhou') DESC, (SELECT 1 FROM paradas p WHERE p.local_id = l.id AND p.rota_id = $3) IS NULL, l.favorito DESC, l.nome
      LIMIT 8`, [e.destinatario_id, e.operacao_id, rotaId ?? 0, e.local_id, termo, String(busca).trim()]);
  return linhas;
}

function posicaoDoRegistro(d) {
  if (d.lat == null || d.lng == null) return null;
  const lat = Number(d.lat), lng = Number(d.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng, precisao: Math.min(100000, Math.max(0, Math.round(Number(d.precisao) || 0))) };
}

/**
 * Várias entregas da mesma rota com o mesmo desfecho, de uma vez: a recepção de um prédio recebe por todos, ou
 * a clínica está fechada para todos. Só entra o que ainda está em aberto naquela rota; o que já tinha sido
 * registrado (ou saiu da rota) é ignorado e contado à parte, para o reenvio de um registro guardado sem sinal
 * não virar erro.
 */
export async function registrarDesfechoEmLote(q, rotaId, ids, d, autor) {
  const lista = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  exigir(lista.length, 'Escolha pelo menos uma entrega.');
  exigir(lista.length <= 300, 'Entregas demais de uma vez.');
  exigir(d.desfecho in DESFECHOS, 'Desfecho inválido.');
  exigir(d.desfecho !== 'entregue' || String(d.recebido_por ?? '').trim(), 'Informe quem recebeu.');
  const abertas = await q(
    `SELECT e.id, e.local_id, t.nome, l.nome AS local FROM entregas e JOIN destinatarios t ON t.id = e.destinatario_id LEFT JOIN locais l ON l.id = e.local_id
      WHERE e.id = ANY($1::bigint[]) AND e.rota_id = $2 AND e.estado = 'em_rota' ORDER BY t.nome`, [lista, rotaId]);
  for (const e of abertas) await registrarDesfecho(q, e.id, d, autor);
  return { registradas: abertas.map((e) => ({ id: e.id, nome: e.nome })), ignoradas: lista.length - abertas.length, local: abertas[0]?.local ?? null, local_ids: [...new Set(abertas.map((e) => e.local_id))] };
}

// ── Rotas ───────────────────────────────────────────────────────────────────

// Tempo parado em cada parada, para a previsão de chegada: estacionar e subir, mais um tanto por entrega.
// É uma estimativa de partida; com as primeiras rotas feitas dá para trocar pelo tempo medido.
const ATENDIMENTO = {
  porParada: Number(process.env.DESPACHO_ATENDIMENTO_PARADA_S || 180),
  porEntrega: Number(process.env.DESPACHO_ATENDIMENTO_ENTREGA_S || 60),
};

async function fecharRotaSeAcabou(q, rotaId) {
  const resta = await q.um("SELECT count(*) AS n FROM entregas WHERE rota_id = $1 AND estado = 'em_rota'", [rotaId]);
  // rota terminada: a posição do entregador deixa de ser guardada
  if (resta.n === 0) await q("UPDATE rotas SET estado = 'concluida', posicao_lat = NULL, posicao_lng = NULL, posicao_precisao = NULL, posicao_em = NULL WHERE id = $1 AND estado = 'liberada'", [rotaId]);
}

/** Posição do entregador, mandada pelo celular dele enquanto a rota está em andamento. Guarda só a última. */
export async function registrarPosicao(q, rotaId, d) {
  const lat = Number(d.lat), lng = Number(d.lng);
  exigir(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180, 'Posição inválida.');
  const precisao = Math.min(100000, Math.max(0, Math.round(Number(d.precisao) || 0)));
  const r = await q.um(
    `UPDATE rotas SET posicao_lat = $1, posicao_lng = $2, posicao_precisao = $3, posicao_em = now(), iniciada_em = coalesce(iniciada_em, now())
      WHERE id = $4 AND estado = 'liberada' RETURNING posicao_em`, [lat, lng, precisao, rotaId]);
  exigir(r, 'A rota não está em andamento.', 409);
  return { lat, lng, precisao, em: r.posicao_em };
}

const FUSO = process.env.DESPACHO_FUSO || 'America/Fortaleza';
/** Dia e hora de agora no fuso da operação: { dia: 'AAAA-MM-DD', segundos desde a meia-noite }. */
function agoraNoFuso() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, segundos: Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second) };
}
/**
 * De que hora a rota é contada: de agora, quando ela já está na rua no dia dela (ou depois); da hora de saída
 * marcada, enquanto está sendo montada ou foi liberada de véspera.
 */
function relogioDaRota(rota) {
  const agora = agoraNoFuso();
  const aoVivo = rota.estado === 'liberada' && String(rota.dia) <= agora.dia;
  return { segundos: aoVivo ? agora.segundos : rota.saida_min * 60, aoVivo, hoje: String(rota.dia) === agora.dia };
}
const tempoNaParada = (entregas) => ATENDIMENTO.porParada + ATENDIMENTO.porEntrega * entregas;

export const partidaAtual = (q) => q.um('SELECT id, nome, lat, lng FROM locais WHERE partida AND lat IS NOT NULL LIMIT 1');
/** De onde a rota sai: o ponto avulso dela, se tiver; senão a partida da conta. `avulsa` diz qual dos dois. */
async function partidaDaRota(q, rotaId) {
  const r = await q.um('SELECT partida_nome, partida_lat, partida_lng FROM rotas WHERE id = $1', [rotaId]);
  if (r?.partida_lat != null) return { id: null, nome: r.partida_nome || 'Ponto de partida', lat: r.partida_lat, lng: r.partida_lng, avulsa: true };
  const p = await partidaAtual(q);
  return p ? { ...p, avulsa: false } : null;
}
/** Ponto de partida avulso vindo do painel: { nome, lat, lng } válido, null (volta à da conta) ou undefined. */
function lerPartida(p) {
  if (p === undefined) return undefined;
  if (p === null || p === '') return null;
  const lat = Number(p.lat), lng = Number(p.lng);
  exigir(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0), 'Ponto de partida inválido.');
  return { nome: String(p.nome ?? '').trim().slice(0, 120) || 'Ponto de partida', lat, lng };
}

/** Tempo de carro entre a partida e as paradas, pelo serviço de ruas. null quando ele não responde (vale linha reta). */
async function custos(paradas, partida) {
  return (await ruas.matriz(pontosDaMatriz(paradas, partida)))?.segundos ?? null;
}

/** Guarda na rota o caminho por ruas da ordem atual; sem o serviço de ruas, a rota fica marcada como linha reta. */
async function atualizarTrajeto(q, rotaId) {
  const paradas = await q('SELECT l.lat, l.lng FROM paradas p JOIN locais l ON l.id = p.local_id WHERE p.rota_id = $1 ORDER BY p.ordem', [rotaId]);
  const partida = await partidaDaRota(q, rotaId);
  const t = await ruas.trajeto(pontosDaMatriz(paradas, partida));
  // pernas: segundos até cada parada com ponto. Sem partida, a primeira parada é o começo (zero).
  const pernas = t ? (partida ? t.pernas : [0, ...t.pernas]) : null;
  if (t) await q("UPDATE rotas SET trajeto = $1, metros = $2, segundos = $3, pernas = $4, trajeto_fonte = 'ruas' WHERE id = $5", [JSON.stringify(t.linha), t.metros, t.segundos, JSON.stringify(pernas), rotaId]);
  else {
    // sem o serviço de ruas a previsão não some: o tempo de cada trecho é estimado pela linha reta
    const pts = pontosDaMatriz(paradas, partida);
    const estimadas = pts.slice(1).map((p, i) => Math.round(distanciaKm(pts[i], p) * 1000 * SEGUNDOS_POR_METRO));
    await q("UPDATE rotas SET trajeto = NULL, metros = NULL, segundos = NULL, pernas = $1, trajeto_fonte = 'reta' WHERE id = $2", [JSON.stringify(partida ? estimadas : [0, ...estimadas]), rotaId]);
  }
}

/**
 * Põe as paradas na melhor ordem (tempo de carro quando há serviço de ruas) e refaz o trajeto. Quando algum local
 * tem horário de recebimento, a ordem é feita pelo relógio: sai na hora da rota, conta o tempo parado em cada
 * lugar e evita chegar com o local fechado, mesmo que o caminho fique mais longo.
 */
async function ordenar(q, rotaId) {
  const rota = await q.um('SELECT estado, dia, saida_min FROM rotas WHERE id = $1', [rotaId]);
  const paradas = (await q(
    `SELECT p.local_id AS id, l.lat, l.lng, l.horarios,
            (SELECT count(*) FROM entregas e WHERE e.rota_id = p.rota_id AND e.local_id = p.local_id AND e.estado = 'em_rota') AS carga
       FROM paradas p JOIN locais l ON l.id = p.local_id WHERE p.rota_id = $1 ORDER BY p.ordem`, [rotaId])).map((p) => ({ ...p, janelas: emSegundos(p.horarios) }));
  const partida = await partidaDaRota(q, rotaId);
  const r = otimizar(paradas, partida, await custos(paradas, partida), { saida: relogioDaRota(rota).segundos, servico: (p) => tempoNaParada(p.carga) });
  for (const [i, localId] of r.ordem.entries()) await q('UPDATE paradas SET ordem = $1 WHERE rota_id = $2 AND local_id = $3', [i + 1, rotaId, localId]);
  await atualizarTrajeto(q, rotaId);
  return r;
}

/**
 * Refaz a ordem do que falta numa rota em andamento, a partir de onde o entregador está: a posição dele, se foi
 * mandada nos últimos 5 minutos; senão a última parada que ele fez; senão a partida. As paradas já feitas vão
 * para o começo, na ordem em que foram feitas (é assim que o tempo do trecho até a próxima fica certo). As que o
 * entregador deixou para depois ficam no fim. Devolve true se a ordem mudou.
 */
export async function reordenarRestantes(q, rotaId) {
  const rota = await q.um('SELECT estado, dia, saida_min, posicao_lat, posicao_lng, posicao_em FROM rotas WHERE id = $1', [rotaId]);
  exigir(rota, 'Rota não encontrada.', 404);
  const paradas = (await q(
    `SELECT p.local_id AS id, p.ordem, p.adiada_em, l.lat, l.lng, l.horarios,
            (SELECT count(*) FROM entregas e WHERE e.rota_id = p.rota_id AND e.local_id = p.local_id AND e.estado = 'em_rota') AS carga,
            (SELECT max(v.em) FROM eventos v WHERE v.rota_id = p.rota_id AND v.tipo = 'desfecho' AND (v.detalhe->>'local_id')::bigint = p.local_id) AS feita_em
       FROM paradas p JOIN locais l ON l.id = p.local_id WHERE p.rota_id = $1 ORDER BY p.ordem`, [rotaId])).map((p) => ({ ...p, janelas: emSegundos(p.horarios) }));
  const quando = (d) => (d ? new Date(d).getTime() : 0);
  const feitas = paradas.filter((p) => !p.carga).sort((a, b) => quando(a.feita_em) - quando(b.feita_em) || a.ordem - b.ordem);
  const abertas = paradas.filter((p) => p.carga > 0);
  const recente = rota.posicao_lat != null && Date.now() - quando(rota.posicao_em) < 5 * 60_000;
  let origem = recente ? { lat: rota.posicao_lat, lng: rota.posicao_lng } : feitas.filter((p) => p.lat != null).at(-1) ?? (await partidaDaRota(q, rotaId)) ?? null;
  const horario = { saida: relogioDaRota(rota).segundos, servico: (p) => tempoNaParada(p.carga) };
  const nova = feitas.map((p) => p.id);
  // primeiro o que segue no roteiro; depois o que foi deixado para depois, a partir de onde o primeiro grupo termina
  for (const grupo of [abertas.filter((p) => !p.adiada_em), abertas.filter((p) => p.adiada_em)]) {
    if (!grupo.length) continue;
    const r = otimizar(grupo, origem, await custos(grupo, origem), horario);
    nova.push(...r.ordem);
    origem = grupo.find((p) => p.id === r.ordem.filter((id) => !r.semPonto.includes(id)).at(-1)) ?? origem;
  }
  const mudou = nova.some((id, i) => paradas[i].id !== id);
  if (mudou) {
    // em duas passadas, para a ordem nova nunca repetir um número que ainda está em uso
    await q('UPDATE paradas SET ordem = -ordem WHERE rota_id = $1', [rotaId]);
    for (const [i, localId] of nova.entries()) await q('UPDATE paradas SET ordem = $1 WHERE rota_id = $2 AND local_id = $3', [i + 1, rotaId, localId]);
    await atualizarTrajeto(q, rotaId);
  }
  return mudou;
}

/**
 * O entregador deixa uma parada para depois (chegou e estava fechado; volta mais tarde na mesma rota). Ela vai
 * para o fim; as outras seguem na ordem em que estavam (rota fixa: a ordem da central não muda sozinha).
 */
export async function adiarParada(q, rotaId, localId) {
  const p = await q.um(
    `SELECT l.nome, (SELECT count(*) FROM entregas e WHERE e.rota_id = p.rota_id AND e.local_id = p.local_id AND e.estado = 'em_rota') AS carga
       FROM paradas p JOIN locais l ON l.id = p.local_id WHERE p.rota_id = $1 AND p.local_id = $2`, [rotaId, localId]);
  exigir(p, 'Parada não encontrada nesta rota.', 404);
  exigir(p.carga > 0, 'Essa parada já foi concluída.', 409);
  const outras = await q.um(
    `SELECT count(*) AS n FROM paradas p WHERE p.rota_id = $1 AND p.local_id <> $2 AND p.adiada_em IS NULL
        AND EXISTS (SELECT 1 FROM entregas e WHERE e.rota_id = p.rota_id AND e.local_id = p.local_id AND e.estado = 'em_rota')`, [rotaId, localId]);
  exigir(outras.n > 0, 'Não há outra parada para fazer antes desta.', 409);
  await q('UPDATE paradas SET adiada_em = now(), ordem = (SELECT max(ordem) + 1 FROM paradas WHERE rota_id = $1) WHERE rota_id = $1 AND local_id = $2', [rotaId, localId]);
  await renumerar(q, rotaId);
  await atualizarTrajeto(q, rotaId);
  return { nome: p.nome };
}

const renumerar = (q, rotaId) => q('UPDATE paradas p SET ordem = x.n FROM (SELECT id, row_number() OVER (ORDER BY ordem, id) AS n FROM paradas WHERE rota_id = $1) x WHERE p.id = x.id', [rotaId]);

/**
 * Monta a rota com as entregas pendentes dos locais escolhidos e já deixa as paradas em ordem.
 * `d.ordem_pronta` (lista de locais já em ordem de visita) pula a otimização: é o que a divisão automática usa.
 */
/** Hora de saída em minutos desde a meia-noite; sem valor, 8h. */
function lerSaida(v) {
  if (v == null || v === '') return 480;
  const n = Number(v);
  exigir(Number.isInteger(n) && n >= 0 && n <= 1439, 'Hora de saída inválida.');
  return n;
}

export async function criarRota(q, operacaoId, d) {
  const locais = [...new Set((d.local_ids ?? []).map(Number).filter(Number.isFinite))];
  exigir(locais.length, 'Escolha pelo menos um local.');
  exigir(/^\d{4}-\d{2}-\d{2}$/.test(d.dia ?? ''), 'Informe o dia da rota.');
  exigir(await q.um("SELECT 1 FROM operacoes WHERE id = $1 AND estado = 'aberta'", [operacaoId]), 'Operação não encontrada ou encerrada.', 404);
  // número seguinte ao maior "Rota N" que existe: desfazer uma rota do meio não repete nome
  const nomes = await q('SELECT nome FROM rotas WHERE operacao_id = $1', [operacaoId]);
  const numero = Math.max(0, ...nomes.map((r) => Number(/^Rota (\d+)$/.exec(r.nome)?.[1] ?? 0))) + 1;
  const avulsa = lerPartida(d.partida) ?? null;
  const rota = await q.um('INSERT INTO rotas (operacao_id, nome, dia, entregador_id, saida_min, partida_nome, partida_lat, partida_lng) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id',
    [operacaoId, String(d.nome ?? '').trim().slice(0, 80) || `Rota ${numero}`, d.dia, d.entregador_id === 'equipe' ? null : d.entregador_id || null, lerSaida(d.saida_min), avulsa?.nome ?? null, avulsa?.lat ?? null, avulsa?.lng ?? null]);
  if (d.entregador_id === 'equipe') await q('UPDATE rotas SET equipe = true WHERE id = $1', [rota.id]);
  const pegas = await q(
    `UPDATE entregas e SET estado = 'em_rota', rota_id = $1
      WHERE e.operacao_id = $2 AND e.estado = 'pendente' AND e.local_id = ANY($3::bigint[])
    RETURNING e.local_id`, [rota.id, operacaoId, locais]);
  exigir(pegas.length, 'Nenhuma entrega esperando nesses locais.', 409);
  const comEntrega = new Set(pegas.map((p) => p.local_id));
  const sequencia = (Array.isArray(d.ordem_pronta) ? d.ordem_pronta.map(Number) : locais).filter((id) => comEntrega.has(id));
  for (const [i, localId] of sequencia.entries()) await q('INSERT INTO paradas (rota_id, local_id, ordem) VALUES ($1, $2, $3)', [rota.id, localId, i + 1]);
  let semPonto = 0;
  // a divisão automática entrega a ordem pronta pelo menor caminho; se algum local da rota tem horário, a ordem é refeita pelo relógio
  const temHorario = await q.um("SELECT 1 FROM paradas p JOIN locais l ON l.id = p.local_id WHERE p.rota_id = $1 AND l.horarios <> '[]'::jsonb LIMIT 1", [rota.id]);
  if (Array.isArray(d.ordem_pronta) && !temHorario) await atualizarTrajeto(q, rota.id);
  else semPonto = (await ordenar(q, rota.id)).semPonto.length;
  const pronta = await detalheRota(q, rota.id);
  return { id: rota.id, nome: pronta.nome, entregas: pegas.length, paradas: sequencia.length, km: pronta.km, minutos: pronta.minutos, sem_ponto: semPonto };
}

/**
 * Divide tudo o que está pronto em várias rotas de uma vez, por região (ver `dividir` em otimizar.js). Usa o tempo
 * de carro entre os locais quando o serviço de ruas responde. Local sem ponto no mapa fica de fora.
 */
export async function criarRotasAutomaticas(q, operacaoId, d) {
  const max = Math.round(Number(d.max_entregas));
  exigir(max >= 1 && max <= 500, 'Informe quantas entregas cabem em cada rota.');
  exigir(/^\d{4}-\d{2}-\d{2}$/.test(d.dia ?? ''), 'Informe o dia das rotas.');
  const locais = await q(
    `SELECT l.id, l.lat, l.lng, count(*) AS carga
       FROM entregas e JOIN locais l ON l.id = e.local_id
      WHERE e.operacao_id = $1 AND e.estado = 'pendente'
      GROUP BY l.id ORDER BY l.id`, [operacaoId]);
  const semPonto = locais.filter((l) => l.lat == null);
  exigir(locais.length > semPonto.length, 'Nenhuma entrega esperando em local com ponto no mapa.', 409);
  const avulsa = lerPartida(d.partida) ?? null;
  const partida = avulsa ?? await partidaAtual(q);
  const { grupos } = dividir(locais, partida, max, await custos(locais, partida));
  const rotas = [];
  for (const g of grupos) rotas.push(await criarRota(q, operacaoId, { dia: d.dia, saida_min: d.saida_min, local_ids: g, ordem_pronta: g, entregador_id: null, partida: avulsa }));
  return { rotas, locais_sem_ponto: semPonto.length, entregas_fora: semPonto.reduce((s, l) => s + l.carga, 0) };
}

export async function listarRotas(q, operacaoId) {
  const rotas = await q(
    `SELECT r.id, r.nome, r.dia, r.estado, r.entregador_id, r.equipe, CASE WHEN r.equipe THEN 'Toda a equipe' ELSE g.nome END AS entregador, r.metros, r.segundos, r.iniciada_em, r.posicao_em, r.saida_min,
            (SELECT count(*) FROM paradas p WHERE p.rota_id = r.id) AS paradas,
            count(e.id) AS entregas,
            count(e.id) FILTER (WHERE e.estado = 'entregue') AS entregues,
            count(e.id) FILTER (WHERE e.estado = 'em_rota') AS faltam,
            (SELECT count(*) FROM eventos v WHERE v.rota_id = r.id AND v.tipo = 'desfecho' AND v.detalhe->>'desfecho' <> 'entregue') AS sem_sucesso
       FROM rotas r
       LEFT JOIN entregadores g ON g.id = r.entregador_id
       LEFT JOIN entregas e ON e.rota_id = r.id
      WHERE r.operacao_id = $1
      GROUP BY r.id, g.nome ORDER BY r.dia DESC, r.id DESC`, [operacaoId]);
  // o que pede atenção em cada rota aberta: atraso contra o plano, paradas alcançadas com o local fechado e a
  // hora em que deve terminar
  for (const r of rotas) {
    Object.assign(r, { ao_vivo: false, atraso_min: null, termino_min: null, fora_do_horario: 0 });
    if (r.estado === 'concluida') continue;
    const d = await detalheRota(q, r.id);
    Object.assign(r, { ao_vivo: d.ao_vivo, atraso_min: d.atraso_min, termino_min: d.termino_min, fora_do_horario: d.paradas.filter((p) => p.fora_do_horario).length });
  }
  return rotas;
}

/** Todas as rotas da operação com as paradas em ordem, a coordenada de cada uma e o trajeto, para o mapa geral. */
export async function mapaRotas(q, operacaoId) {
  const paradas = await q(
    `SELECT p.rota_id, p.ordem, l.nome, l.lat, l.lng, l.ponto_aproximado,
            (SELECT count(*) FROM entregas e WHERE e.rota_id = p.rota_id AND e.local_id = p.local_id) AS entregas
       FROM paradas p JOIN rotas r ON r.id = p.rota_id JOIN locais l ON l.id = p.local_id
      WHERE r.operacao_id = $1 ORDER BY p.rota_id, p.ordem`, [operacaoId]);
  const trajetos = await q('SELECT id AS rota_id, trajeto FROM rotas WHERE operacao_id = $1 AND trajeto IS NOT NULL', [operacaoId]);
  // onde está cada entregador com rota em andamento
  const posicoes = await q(
    `SELECT r.id AS rota_id, r.posicao_lat AS lat, r.posicao_lng AS lng, r.posicao_em AS em, CASE WHEN r.equipe THEN 'Equipe' ELSE g.nome END AS entregador
       FROM rotas r LEFT JOIN entregadores g ON g.id = r.entregador_id
      WHERE r.operacao_id = $1 AND r.estado = 'liberada' AND r.posicao_lat IS NOT NULL`, [operacaoId]);
  const partidas = await q('SELECT id AS rota_id, partida_nome AS nome, partida_lat AS lat, partida_lng AS lng FROM rotas WHERE operacao_id = $1 AND partida_lat IS NOT NULL', [operacaoId]);
  return { partida: (await partidaAtual(q)) ?? null, partidas, paradas, trajetos, posicoes };
}

export async function detalheRota(q, rotaId) {
  const rota = await q.um(
    `SELECT r.id, r.nome, r.dia, r.estado, r.operacao_id, r.entregador_id, r.equipe, CASE WHEN r.equipe THEN 'Toda a equipe' ELSE g.nome END AS entregador, o.nome AS operacao,
            r.trajeto, r.metros, r.segundos, r.trajeto_fonte, r.pernas, r.iniciada_em, r.saida_min,
            r.posicao_lat, r.posicao_lng, r.posicao_precisao, r.posicao_em
       FROM rotas r JOIN operacoes o ON o.id = r.operacao_id LEFT JOIN entregadores g ON g.id = r.entregador_id WHERE r.id = $1`, [rotaId]);
  exigir(rota, 'Rota não encontrada.', 404);
  const paradas = await q(
    `SELECT p.local_id, p.ordem, (p.adiada_em IS NOT NULL) AS adiada, l.nome, l.endereco, l.cidade, l.lat, l.lng, l.observacao, l.ponto_aproximado, l.horarios
       FROM paradas p JOIN locais l ON l.id = p.local_id WHERE p.rota_id = $1 ORDER BY p.ordem`, [rotaId]);
  const entregas = await q(
    `SELECT e.id, e.local_id, e.estado, e.desfecho, e.complemento, e.quantidade, e.descricao, e.recebido_por, e.observacao, e.entregue_em,
            d.nome, d.telefone
       FROM entregas e JOIN destinatarios d ON d.id = e.destinatario_id WHERE e.rota_id = $1 ORDER BY d.nome`, [rotaId]);
  // tentativas sem sucesso: a entrega já saiu da rota, mas o que houve fica no histórico da parada
  const tentativas = await q(
    `SELECT v.entrega_id AS id, (v.detalhe->>'local_id')::bigint AS local_id, v.detalhe->>'desfecho' AS desfecho,
            v.detalhe->>'observacao' AS observacao, v.em, d.nome
       FROM eventos v JOIN entregas e ON e.id = v.entrega_id JOIN destinatarios d ON d.id = e.destinatario_id
      WHERE v.rota_id = $1 AND v.tipo = 'desfecho' AND v.detalhe->>'desfecho' IN ('ausente', 'local_fechado', 'mudou_endereco')
      ORDER BY v.em`, [rotaId]);
  const partida = await partidaDaRota(q, rotaId);
  for (const p of paradas) {
    p.entregas = entregas.filter((e) => e.local_id === p.local_id);
    p.tentativas = tentativas.filter((t) => t.local_id === p.local_id);
    p.adiada = p.adiada && p.entregas.some((e) => e.estado === 'em_rota'); // depois de feita, a marca não interessa mais
  }
  // quilômetros e minutos reais quando há trajeto por ruas; senão, estimativa em linha reta e sem tempo
  const km = rota.metros != null ? Math.round(rota.metros / 100) / 10 : estimarKm(paradas, partida);
  const minutos = rota.segundos != null ? Math.max(1, Math.round(rota.segundos / 60)) : null;

  // Previsão: a rota percorrida no relógio. Conta a partir de agora (rota na rua) ou da hora de saída (rota ainda
  // sendo montada, ou liberada de véspera): direção de cada trecho, espera quando chega antes de o local abrir e
  // o tempo parado em cada parada. `previsao_s` = segundos até chegar; `chegada_min` = a hora no relógio.
  const pernas = Array.isArray(rota.pernas) ? rota.pernas : null;
  const relogio = relogioDaRota(rota);
  let t = relogio.segundos, comPonto = 0;
  for (const p of paradas) {
    const perna = p.lat != null ? pernas?.[comPonto++] ?? 0 : 0;
    const aFazer = p.entregas.filter((e) => e.estado === 'em_rota').length;
    Object.assign(p, { previsao_s: null, chegada_min: null, espera_s: 0, fora_do_horario: false });
    if (!aFazer || !pernas) continue;
    t += perna;
    const e = encaixar(t, emSegundos(p.horarios));
    Object.assign(p, { previsao_s: t - relogio.segundos, chegada_min: Math.round(t / 60) % 1440, espera_s: e.espera, fora_do_horario: e.fora });
    t = e.inicio + tempoNaParada(aFazer);
  }
  const decorrido = t - relogio.segundos;
  // O plano: a rota inteira (o que já foi feito também) contada da hora de saída marcada. Com a rota na rua no
  // dia dela, a diferença entre o término previsto agora e o término do plano é o atraso.
  let plano = rota.saida_min * 60, k = 0;
  for (const p of paradas) {
    plano += p.lat != null ? pernas?.[k++] ?? 0 : 0;
    plano = encaixar(plano, emSegundos(p.horarios)).inicio + tempoNaParada(p.entregas.length + p.tentativas.length);
  }
  const falta = paradas.some((p) => p.entregas.some((e) => e.estado === 'em_rota'));
  const atraso = pernas && relogio.aoVivo && relogio.hoje && falta ? Math.round((t - plano) / 60) : null;
  const posicao = rota.estado === 'liberada' && rota.posicao_lat != null
    ? { lat: rota.posicao_lat, lng: rota.posicao_lng, precisao: rota.posicao_precisao, em: rota.posicao_em } : null;
  const { pernas: _p, posicao_lat: _a, posicao_lng: _b, posicao_precisao: _c, posicao_em: _d, ...limpa } = rota;
  return { ...limpa, partida: partida ?? null, paradas, km, minutos, posicao, ao_vivo: relogio.aoVivo, atraso_min: atraso,
    previsao_total_s: pernas && decorrido ? decorrido : null, termino_min: pernas && decorrido ? Math.round(t / 60) % 1440 : null };
}

export async function editarRota(q, rotaId, d) {
  const rota = await q.um('SELECT * FROM rotas WHERE id = $1', [rotaId]);
  exigir(rota, 'Rota não encontrada.', 404);
  if (Array.isArray(d.ordem)) {
    const atuais = (await q('SELECT local_id FROM paradas WHERE rota_id = $1', [rotaId])).map((p) => p.local_id);
    const nova = d.ordem.map(Number);
    exigir(nova.length === atuais.length && atuais.every((id) => nova.includes(id)), 'A ordem precisa ter as mesmas paradas da rota.');
    for (const [i, localId] of nova.entries()) await q('UPDATE paradas SET ordem = $1 WHERE rota_id = $2 AND local_id = $3', [i + 1, rotaId, localId]);
    await atualizarTrajeto(q, rotaId);
  }
  if (d.otimizar) {
    // rota em andamento (já tem parada feita): só o que falta é reordenado, a partir de onde o entregador está
    const emAndamento = rota.estado === 'liberada' && await q.um(
      `SELECT 1 FROM paradas p WHERE p.rota_id = $1 AND NOT EXISTS (SELECT 1 FROM entregas e WHERE e.rota_id = p.rota_id AND e.local_id = p.local_id AND e.estado = 'em_rota') LIMIT 1`, [rotaId]);
    if (emAndamento) await reordenarRestantes(q, rotaId); else await ordenar(q, rotaId);
  }
  if (d.entregador_id !== undefined) {
    // 'equipe': a rota não é de ninguém em particular; aparece no aplicativo de todos os entregadores
    const equipe = d.entregador_id === 'equipe';
    exigir(equipe || !d.entregador_id || await q.um('SELECT 1 FROM entregadores WHERE id = $1 AND ativo', [d.entregador_id]), 'Entregador não encontrado.', 404);
    await q('UPDATE rotas SET entregador_id = $1, equipe = $2 WHERE id = $3', [equipe ? null : d.entregador_id || null, equipe, rotaId]);
  }
  if (d.nome) await q('UPDATE rotas SET nome = $1 WHERE id = $2', [String(d.nome).trim().slice(0, 80), rotaId]);
  if (d.dia) { exigir(/^\d{4}-\d{2}-\d{2}$/.test(d.dia), 'Dia inválido.'); await q('UPDATE rotas SET dia = $1 WHERE id = $2', [d.dia, rotaId]); }
  if (d.saida_min !== undefined) await q('UPDATE rotas SET saida_min = $1 WHERE id = $2', [lerSaida(d.saida_min), rotaId]);
  const partida = lerPartida(d.partida);
  if (partida !== undefined) {
    await q('UPDATE rotas SET partida_nome = $1, partida_lat = $2, partida_lng = $3 WHERE id = $4', [partida?.nome ?? null, partida?.lat ?? null, partida?.lng ?? null, rotaId]);
    // saída nova muda o melhor caminho: rota ainda sem nada feito é reordenada; em andamento, só o trajeto é refeito
    const algoFeito = await q.um(`SELECT 1 FROM paradas p WHERE p.rota_id = $1 AND NOT EXISTS (SELECT 1 FROM entregas e WHERE e.rota_id = p.rota_id AND e.local_id = p.local_id AND e.estado = 'em_rota') LIMIT 1`, [rotaId]);
    if (algoFeito) await atualizarTrajeto(q, rotaId); else await ordenar(q, rotaId);
  }
  if (d.estado === 'liberada') await q("UPDATE rotas SET estado = 'liberada' WHERE id = $1 AND estado = 'montando'", [rotaId]);
  // Voltar para a separação: a rota liberada sai do aplicativo do entregador e volta a ser montada, com as
  // entregas que faltam. Não conta atraso nem espera posição; o que já foi entregue continua registrado.
  if (d.estado === 'montando') {
    const r = await q.um('SELECT estado FROM rotas WHERE id = $1', [rotaId]);
    exigir(r.estado === 'liberada', r.estado === 'concluida' ? 'A rota já foi concluída.' : 'A rota já está em separação.', 409);
    await q(`UPDATE rotas SET estado = 'montando', posicao_lat = NULL, posicao_lng = NULL, posicao_precisao = NULL, posicao_em = NULL, iniciada_em = NULL
              WHERE id = $1`, [rotaId]);
    await q('UPDATE paradas SET adiada_em = NULL WHERE rota_id = $1', [rotaId]);
  }
}

/**
 * Remove a entrega da lista de vez (nome que não devia estar na campanha). Diferente de cancelar: ela some da
 * contagem, da planilha e do histórico. Se estava numa rota, a parada sai quando fica vazia e a rota se ajusta.
 */
export async function removerEntrega(q, id) {
  const e = await q.um('SELECT e.id, e.rota_id, e.local_id, t.nome FROM entregas e JOIN destinatarios t ON t.id = e.destinatario_id WHERE e.id = $1', [id]);
  exigir(e, 'Entrega não encontrada.', 404);
  await q('DELETE FROM entregas WHERE id = $1', [id]);
  let rotaRemovida = false;
  if (e.rota_id) {
    if (!(await q.um('SELECT 1 FROM entregas WHERE rota_id = $1 AND local_id IS NOT DISTINCT FROM $2 LIMIT 1', [e.rota_id, e.local_id]))) {
      await q('DELETE FROM paradas WHERE rota_id = $1 AND local_id = $2', [e.rota_id, e.local_id]);
      await renumerar(q, e.rota_id);
    }
    if ((await q.um('SELECT count(*) AS n FROM paradas WHERE rota_id = $1', [e.rota_id])).n === 0) {
      await q('DELETE FROM rotas WHERE id = $1', [e.rota_id]);
      rotaRemovida = true;
    } else {
      await atualizarTrajeto(q, e.rota_id);
      await fecharRotaSeAcabou(q, e.rota_id);
    }
  }
  return { id, nome: e.nome, rota_id: e.rota_id, rota_removida: rotaRemovida };
}

/**
 * Põe o local como parada da rota (se ainda não for) na posição que menos alonga o caminho, sem mexer na ordem das
 * outras. Com `soEntreAsQueFaltam`, não entra antes de uma parada já feita (rota na rua). Sem ponto, vai para o fim.
 */
async function encaixarParada(q, rotaId, localId, { soEntreAsQueFaltam = false } = {}) {
  if (await q.um('SELECT 1 FROM paradas WHERE rota_id = $1 AND local_id = $2', [rotaId, localId])) return;
  const la = await q(
    `SELECT p.ordem, l.lat, l.lng,
            EXISTS (SELECT 1 FROM entregas e WHERE e.rota_id = p.rota_id AND e.local_id = p.local_id AND e.estado = 'em_rota') AS aberta
       FROM paradas p JOIN locais l ON l.id = p.local_id WHERE p.rota_id = $1 ORDER BY p.ordem`, [rotaId]);
  const novo = await q.um('SELECT lat, lng FROM locais WHERE id = $1', [localId]);
  const partida = await partidaDaRota(q, rotaId);
  // primeira posição permitida: depois da última parada já feita, se a rota está na rua
  let desde = 0;
  if (soEntreAsQueFaltam) la.forEach((p, i) => { if (!p.aberta) desde = i + 1; });
  let posicao = la.length;
  if (novo.lat != null) {
    let menor = Infinity;
    const d = (a, b) => (a?.lat != null && b?.lat != null ? distanciaKm(a, b) : 0);
    for (let i = desde; i <= la.length; i++) {
      const antes = i === 0 ? partida : la[i - 1], depois = la[i];
      const acrescimo = d(antes, novo) + (depois ? d(novo, depois) - d(antes, depois) : 0);
      if (acrescimo < menor) { menor = acrescimo; posicao = i; }
    }
  }
  await q('UPDATE paradas SET ordem = ordem + 1 WHERE rota_id = $1 AND ordem > $2', [rotaId, posicao]);
  await q('INSERT INTO paradas (rota_id, local_id, ordem) VALUES ($1, $2, $3)', [rotaId, localId, posicao + 1]);
}

/**
 * Tira uma parada da rota: vai para outra rota (`destinoId`) ou volta para a fila (sem destino). Só muda o que
 * ainda não foi entregue. Na rota de destino a parada entra na posição que menos alonga o caminho, sem mexer na
 * ordem que já estava lá. Rota que fica sem parada deixa de existir.
 */
export async function moverParada(q, rotaId, localId, destinoId = null) {
  const origem = await q.um('SELECT id, operacao_id FROM rotas WHERE id = $1', [rotaId]);
  exigir(origem && await q.um('SELECT 1 FROM paradas WHERE rota_id = $1 AND local_id = $2', [rotaId, localId]), 'Parada não encontrada nesta rota.', 404);
  if (destinoId) {
    exigir(destinoId !== rotaId, 'Escolha outra rota.');
    const destino = await q.um('SELECT operacao_id FROM rotas WHERE id = $1', [destinoId]);
    exigir(destino?.operacao_id === origem.operacao_id, 'Rota de destino não encontrada.', 404);
  }
  const movidas = destinoId
    ? await q.contar("UPDATE entregas SET rota_id = $1 WHERE rota_id = $2 AND local_id = $3 AND estado = 'em_rota'", [destinoId, rotaId, localId])
    : await q.contar("UPDATE entregas SET rota_id = NULL, estado = 'pendente' WHERE rota_id = $1 AND local_id = $2 AND estado = 'em_rota'", [rotaId, localId]);
  exigir(movidas, 'Não há entrega a fazer nessa parada.', 409);
  // a parada só some da origem se não ficou nada dela lá (o que já foi entregue continua na rota em que foi entregue)
  if (!(await q.um('SELECT 1 FROM entregas WHERE rota_id = $1 AND local_id = $2 LIMIT 1', [rotaId, localId]))) {
    await q('DELETE FROM paradas WHERE rota_id = $1 AND local_id = $2', [rotaId, localId]);
    await renumerar(q, rotaId);
  }
  if (destinoId) {
    await encaixarParada(q, destinoId, localId);
    await q("UPDATE rotas SET estado = 'liberada' WHERE id = $1 AND estado = 'concluida'", [destinoId]);
    await atualizarTrajeto(q, destinoId);
  }
  if ((await q.um('SELECT count(*) AS n FROM paradas WHERE rota_id = $1', [rotaId])).n === 0) {
    await q('DELETE FROM rotas WHERE id = $1', [rotaId]);
    return { rota_removida: true, movidas };
  }
  await atualizarTrajeto(q, rotaId);
  await fecharRotaSeAcabou(q, rotaId);
  return { rota_removida: false, movidas };
}

/** Desfaz a rota: o que ainda não foi entregue volta para a fila. O que já foi entregue continua entregue. */
export async function desfazerRota(q, rotaId) {
  exigir(await q.um('SELECT 1 FROM rotas WHERE id = $1', [rotaId]), 'Rota não encontrada.', 404);
  const voltaram = await q.contar("UPDATE entregas SET estado = 'pendente', rota_id = NULL WHERE rota_id = $1 AND estado = 'em_rota'", [rotaId]);
  await q('DELETE FROM rotas WHERE id = $1', [rotaId]);
  return voltaram;
}

/**
 * Volta a operação ao começo, para limpar os testes: desfaz as rotas, apaga os registros de entrega e desfaz o que
 * eles tinham mudado no cadastro (endereço marcado como antigo, pessoa marcada como "não atende mais", local tirado
 * da entrega). Entregas canceladas continuam canceladas. Com `enderecos`, tudo o que estava confirmado nesta
 * operação volta para "a confirmar".
 */
export async function recomecarOperacao(q, operacaoId, { nome = '', enderecos = false } = {}) {
  const op = await q.um('SELECT nome FROM operacoes WHERE id = $1', [operacaoId]);
  exigir(op, 'Operação não encontrada.', 404);
  exigir(chave(nome) === chave(op.nome), 'Escreva o nome da operação para confirmar.');
  const rotas = (await q('SELECT id FROM rotas WHERE operacao_id = $1', [operacaoId])).map((r) => r.id);
  // o que os registros tinham mudado no cadastro, do mais novo para o mais antigo
  const registros = await q(
    `SELECT v.id, v.entrega_id, v.detalhe, e.destinatario_id, e.local_id FROM eventos v JOIN entregas e ON e.id = v.entrega_id
      WHERE e.operacao_id = $1 AND v.tipo = 'desfecho' ORDER BY v.em DESC, v.id DESC`, [operacaoId]);
  for (const v of registros) {
    const d = v.detalhe ?? {};
    if (d.desfecho === 'nao_atende_mais') await q("UPDATE destinatarios SET situacao = 'ativo' WHERE id = $1", [v.destinatario_id]);
    if (d.desfecho === 'mudou_endereco' && d.local_id) {
      await q("UPDATE enderecos SET estado = 'herdado' WHERE destinatario_id = $1 AND local_id = $2 AND estado = 'falhou'", [v.destinatario_id, d.local_id]);
      // a entrega volta para o local de onde tinha saído, se ninguém escolheu outro depois
      if (await q.um('SELECT 1 FROM locais WHERE id = $1', [d.local_id])) await q('UPDATE entregas SET local_id = $1 WHERE id = $2 AND local_id IS NULL', [d.local_id, v.entrega_id]);
    }
  }
  await q("DELETE FROM eventos v USING entregas e WHERE e.id = v.entrega_id AND e.operacao_id = $1 AND v.tipo IN ('desfecho', 'reabertura')", [operacaoId]);
  await q('DELETE FROM rotas WHERE operacao_id = $1', [operacaoId]);
  await q(
    `UPDATE entregas SET estado = 'pendente', rota_id = NULL, desfecho = NULL, recebido_por = '', foto = '', assinatura = '', tentativas = 0, entregue_em = NULL
      WHERE operacao_id = $1 AND estado <> 'cancelada'`, [operacaoId]);
  let voltaram = 0;
  if (enderecos) voltaram = await q.contar(
    `UPDATE enderecos en SET estado = 'herdado', confirmado_em = NULL
      WHERE en.estado = 'confirmado' AND EXISTS (SELECT 1 FROM entregas e WHERE e.operacao_id = $1 AND e.destinatario_id = en.destinatario_id AND e.local_id = en.local_id)`, [operacaoId]);
  return { rotas: rotas.length, rota_ids: rotas, registros: registros.length, enderecos: voltaram };
}

/**
 * Apaga a operação inteira: entregas, rotas, paradas e registros. Antes, desfaz o que os registros tinham mudado no
 * cadastro (como no recomeçar). Com `cadastro`, apaga também os destinatários e os locais que só existiam por causa
 * dela (sem entrega em outra operação; a partida e os favoritos ficam). Pede o nome da operação escrito.
 */
export async function apagarOperacao(q, operacaoId, { nome = '', cadastro = false } = {}) {
  const op = await q.um('SELECT nome FROM operacoes WHERE id = $1', [operacaoId]);
  exigir(op, 'Operação não encontrada.', 404);
  exigir(chave(nome) === chave(op.nome), 'Escreva o nome da operação para confirmar.');
  const desfeito = await recomecarOperacao(q, operacaoId, { nome });
  const pessoas = (await q('SELECT DISTINCT destinatario_id AS id FROM entregas WHERE operacao_id = $1', [operacaoId])).map((x) => x.id);
  const locais = (await q(
    `SELECT DISTINCT local_id AS id FROM entregas WHERE operacao_id = $1 AND local_id IS NOT NULL
     UNION SELECT DISTINCT en.local_id FROM enderecos en JOIN entregas e ON e.destinatario_id = en.destinatario_id WHERE e.operacao_id = $1`, [operacaoId])).map((x) => x.id);
  const entregas = await q.contar('DELETE FROM entregas WHERE operacao_id = $1', [operacaoId]);
  await q('DELETE FROM operacoes WHERE id = $1', [operacaoId]);
  let destinatarios = 0, locaisApagados = 0;
  if (cadastro) {
    destinatarios = await q.contar('DELETE FROM destinatarios d WHERE d.id = ANY($1::bigint[]) AND NOT EXISTS (SELECT 1 FROM entregas e WHERE e.destinatario_id = d.id)', [pessoas]);
    locaisApagados = await q.contar(
      `DELETE FROM locais l WHERE l.id = ANY($1::bigint[]) AND NOT l.partida AND NOT l.favorito
          AND NOT EXISTS (SELECT 1 FROM entregas e WHERE e.local_id = l.id)
          AND NOT EXISTS (SELECT 1 FROM enderecos en WHERE en.local_id = l.id)
          AND NOT EXISTS (SELECT 1 FROM paradas p WHERE p.local_id = l.id)`, [locais]);
  }
  return { nome: op.nome, entregas, rotas: desfeito.rotas, rota_ids: desfeito.rota_ids, destinatarios, locais: locaisApagados };
}

// ── Entregadores ────────────────────────────────────────────────────────────

export async function salvarEntregador(q, id, d) {
  const atual = id ? await q.um('SELECT * FROM entregadores WHERE id = $1', [id]) : null;
  exigir(!id || atual, 'Entregador não encontrado.', 404);
  const nome = String(d.nome ?? atual?.nome ?? '').trim().slice(0, 80);
  exigir(nome, 'Informe o nome.');
  const telefone = String(d.telefone ?? atual?.telefone ?? '').trim().slice(0, 30);
  const ativo = d.ativo === undefined ? atual?.ativo ?? true : !!d.ativo;
  if (id) return q.um('UPDATE entregadores SET nome = $1, telefone = $2, ativo = $3 WHERE id = $4 RETURNING id, nome, telefone, ativo', [nome, telefone, ativo, id]);
  return q.um('INSERT INTO entregadores (nome, telefone) VALUES ($1, $2) RETURNING id, nome, telefone, ativo', [nome, telefone]);
}

/**
 * Distribui as rotas sem entregador entre os entregadores ativos, equilibrando o tempo de trabalho de cada um no
 * dia (direção mais o tempo parado nas paradas). As rotas maiores são atribuídas primeiro, sempre a quem está com
 * menos carga naquele dia. Quem já tem rota no dia entra na conta com a carga que já tem.
 */
export async function distribuirEntregadores(q, operacaoId) {
  const entregadores = await q('SELECT id, nome FROM entregadores WHERE ativo ORDER BY id');
  exigir(entregadores.length, 'Cadastre pelo menos um entregador.', 409);
  const rotas = await q(
    `SELECT r.id, r.nome, r.dia, r.entregador_id, r.equipe, coalesce(r.segundos, 0) AS segundos,
            (SELECT count(*) FROM paradas p WHERE p.rota_id = r.id) AS paradas,
            (SELECT count(*) FROM entregas e WHERE e.rota_id = r.id AND e.estado = 'em_rota') AS faltam
       FROM rotas r WHERE r.operacao_id = $1 AND r.estado <> 'concluida' ORDER BY r.id`, [operacaoId]);
  const peso = (r) => r.segundos + ATENDIMENTO.porParada * r.paradas + ATENDIMENTO.porEntrega * r.faltam;
  const carga = new Map(); // "dia|entregador" → segundos de trabalho
  const chave = (dia, id) => `${dia}|${id}`;
  for (const r of rotas) if (r.entregador_id) carga.set(chave(r.dia, r.entregador_id), (carga.get(chave(r.dia, r.entregador_id)) ?? 0) + peso(r));
  const livres = rotas.filter((r) => !r.entregador_id && !r.equipe).sort((a, b) => peso(b) - peso(a));
  exigir(livres.length, 'Todas as rotas já têm entregador.', 409);
  const atribuidas = [];
  for (const r of livres) {
    const escolhido = entregadores.reduce((m, g) => ((carga.get(chave(r.dia, g.id)) ?? 0) < (carga.get(chave(r.dia, m.id)) ?? 0) ? g : m));
    await q('UPDATE rotas SET entregador_id = $1 WHERE id = $2', [escolhido.id, r.id]);
    carga.set(chave(r.dia, escolhido.id), (carga.get(chave(r.dia, escolhido.id)) ?? 0) + peso(r));
    atribuidas.push({ rota: r.nome, entregador: escolhido.nome });
  }
  return { atribuidas };
}

/** As rotas que o entregador vê no aplicativo: as que estão na rua com ele e as que ele concluiu nos últimos dias. */
export async function rotasDoEntregador(q, entregadorId) {
  return q(
    `SELECT r.id, r.nome, r.dia, r.estado, r.saida_min, o.nome AS operacao,
            (SELECT count(*) FROM paradas p WHERE p.rota_id = r.id) AS paradas,
            count(e.id) AS entregas, count(e.id) FILTER (WHERE e.estado = 'em_rota') AS faltam
       FROM rotas r JOIN operacoes o ON o.id = r.operacao_id LEFT JOIN entregas e ON e.rota_id = r.id
      WHERE (r.entregador_id = $1 OR r.equipe) AND (r.estado = 'liberada' OR (r.estado = 'concluida' AND r.dia >= current_date - 2))
      GROUP BY r.id, o.nome ORDER BY (r.estado = 'liberada') DESC, r.dia, r.id`, [entregadorId]);
}

// ── Resultados ──────────────────────────────────────────────────────────────

/** O que aconteceu na operação: quanto foi entregue, por que não foi, e o previsto contra o real de cada rota. */
export async function desempenho(q, operacaoId) {
  exigir(await q.um('SELECT 1 FROM operacoes WHERE id = $1', [operacaoId]), 'Operação não encontrada.', 404);
  const entregas = await q.um(
    `SELECT count(*) FILTER (WHERE estado <> 'cancelada') AS total,
            count(*) FILTER (WHERE estado = 'entregue') AS entregues,
            count(*) FILTER (WHERE estado = 'entregue' AND tentativas = 1) AS de_primeira,
            count(*) FILTER (WHERE estado = 'entregue' AND tentativas > 1) AS com_mais_tentativas,
            count(*) FILTER (WHERE estado = 'falhou') AS encerradas_sem_entrega,
            count(*) FILTER (WHERE estado IN ('pendente', 'em_rota') AND tentativas > 0) AS aguardando_nova_tentativa,
            count(*) FILTER (WHERE estado IN ('pendente', 'em_rota') AND tentativas = 0) AS ainda_sem_tentativa
       FROM entregas WHERE operacao_id = $1`, [operacaoId]);
  const motivos = await q(
    `SELECT v.detalhe->>'desfecho' AS desfecho, count(*) AS vezes
       FROM eventos v JOIN entregas e ON e.id = v.entrega_id
      WHERE e.operacao_id = $1 AND v.tipo = 'desfecho' AND v.detalhe->>'desfecho' <> 'entregue'
      GROUP BY 1 ORDER BY 2 DESC`, [operacaoId]);
  const rotas = await q(
    `SELECT r.id, r.nome, r.dia, r.estado, CASE WHEN r.equipe THEN 'Toda a equipe' ELSE g.nome END AS entregador, r.segundos, r.iniciada_em,
            (SELECT count(*) FROM paradas p WHERE p.rota_id = r.id) AS paradas,
            x.primeiro, x.ultimo, x.registros, x.entregues
       FROM rotas r
       LEFT JOIN entregadores g ON g.id = r.entregador_id
       JOIN LATERAL (SELECT min(v.em) AS primeiro, max(v.em) AS ultimo, count(*) AS registros,
                            count(*) FILTER (WHERE v.detalhe->>'desfecho' = 'entregue') AS entregues
                       FROM eventos v WHERE v.rota_id = r.id AND v.tipo = 'desfecho') x ON x.registros > 0
      WHERE r.operacao_id = $1 ORDER BY r.dia, r.id`, [operacaoId]);
  for (const r of rotas) {
    // começo: quando o entregador ligou a localização; sem isso, o primeiro registro
    const inicio = r.iniciada_em && r.iniciada_em < r.primeiro ? r.iniciada_em : r.primeiro;
    r.real_s = Math.round((new Date(r.ultimo) - new Date(inicio)) / 1000);
    r.previsto_s = r.segundos != null ? r.segundos + ATENDIMENTO.porParada * r.paradas + ATENDIMENTO.porEntrega * r.registros : null;
  }
  const entregadores = await q(
    `SELECT v.autor AS nome, count(*) AS registros, count(*) FILTER (WHERE v.detalhe->>'desfecho' = 'entregue') AS entregues
       FROM eventos v JOIN entregas e ON e.id = v.entrega_id
      WHERE e.operacao_id = $1 AND v.tipo = 'desfecho' AND v.autor NOT IN ('painel', '')
      GROUP BY 1 ORDER BY 3 DESC, 1`, [operacaoId]);
  return { entregas, motivos, rotas, entregadores };
}

/**
 * A operação inteira, uma linha por entrega, para a planilha de prestação de contas: situação, quem recebeu,
 * quando, quem registrou, em qual rota e a que distância do local o registro foi feito.
 */
/**
 * Recortes da planilha ("baixar por situação"). Cada um é um filtro sobre a entrega `e`; `todas` não filtra.
 * "Faltam" é o que ainda precisa sair para a rua: pendente (na fila) ou em rota.
 */
export const SITUACOES = {
  todas:        { nome: 'Todas', onde: 'true' },
  faltam:       { nome: 'Faltam entregar', onde: "e.estado IN ('pendente', 'em_rota')" },
  entregues:    { nome: 'Entregues', onde: "e.estado = 'entregue'" },
  em_rota:      { nome: 'Em rota', onde: "e.estado = 'em_rota'" },
  fila:         { nome: 'Na fila (sem rota)', onde: "e.estado = 'pendente'" },
  sem_endereco: { nome: 'Sem endereço', onde: "e.estado = 'pendente' AND (e.local_id IS NULL OR l.lat IS NULL)" },
  mudou:        { nome: 'Mudou de endereço', onde: "e.estado IN ('pendente', 'em_rota') AND e.desfecho = 'mudou_endereco'" },
  tentativa:    { nome: 'Ausente ou fechado', onde: "e.estado IN ('pendente', 'em_rota') AND e.desfecho IN ('ausente', 'local_fechado')" },
  nao_entregues:{ nome: 'Não entregues (não atende mais, recusou)', onde: "e.estado = 'falhou'" },
  canceladas:   { nome: 'Canceladas', onde: "e.estado = 'cancelada'" },
};

export async function exportar(q, operacaoId, situacao = 'todas') {
  const op = await q.um('SELECT nome FROM operacoes WHERE id = $1', [operacaoId]);
  exigir(op, 'Operação não encontrada.', 404);
  const recorte = SITUACOES[situacao];
  exigir(recorte, 'Situação inválida.');
  const linhas = await q(
    `SELECT e.posicao, d.nome, d.documento, l.nome AS local, l.endereco, l.cidade, e.complemento, e.quantidade, e.descricao,
            e.estado, e.desfecho, e.local_id, en.estado AS endereco_estado, e.recebido_por, e.entregue_em, e.tentativas, e.observacao,
            (e.foto <> '') AS tem_foto, (e.assinatura <> '') AS tem_assinatura, r.nome AS rota, r.dia AS rota_dia, u.autor AS registrado_por, u.em AS registrado_em,
            (u.detalhe->>'distancia_m')::integer AS distancia_m
       FROM entregas e
       JOIN destinatarios d ON d.id = e.destinatario_id
       LEFT JOIN locais l ON l.id = e.local_id
       LEFT JOIN enderecos en ON en.destinatario_id = e.destinatario_id AND en.local_id = e.local_id
       LEFT JOIN LATERAL (SELECT v.autor, v.em, v.detalhe, v.rota_id FROM eventos v
                           WHERE v.entrega_id = e.id AND v.tipo = 'desfecho' ORDER BY v.em DESC, v.id DESC LIMIT 1) u ON true
       LEFT JOIN rotas r ON r.id = coalesce(e.rota_id, u.rota_id)
      WHERE e.operacao_id = $1 AND (${recorte.onde}) ORDER BY e.posicao NULLS LAST, d.nome`, [operacaoId]);
  return { operacao: op.nome, linhas, recorte: recorte.nome };
}

/** Quantas entregas há em cada recorte da planilha, para o menu de baixar. */
export async function contarSituacoes(q, operacaoId) {
  const colunas = Object.entries(SITUACOES).map(([k, v]) => `count(*) FILTER (WHERE ${v.onde}) AS ${k}`).join(', ');
  const n = await q.um(`SELECT ${colunas} FROM entregas e LEFT JOIN locais l ON l.id = e.local_id WHERE e.operacao_id = $1`, [operacaoId]);
  return Object.entries(SITUACOES).map(([id, v]) => ({ id, nome: v.nome, total: Number(n[id]) }));
}

// ── Acompanhamento (quem recebe) ────────────────────────────────────────────

/**
 * O que quem recebe vê pelo link: a situação da entrega e, quando o entregador está na rua, a previsão de
 * chegada, quantas paradas faltam antes e onde ele está. Mostra o mínimo: nada de outras entregas da rota.
 */
export async function acompanhar(q, entregaId) {
  const e = await q.um(
    `SELECT e.estado, e.desfecho, e.rota_id, e.local_id, e.complemento, e.recebido_por, e.entregue_em, e.tentativas, e.descricao, e.quantidade,
            d.nome, l.nome AS local, l.lat, l.lng, l.ponto_aproximado
       FROM entregas e JOIN destinatarios d ON d.id = e.destinatario_id LEFT JOIN locais l ON l.id = e.local_id WHERE e.id = $1`, [entregaId]);
  exigir(e, 'Entrega não encontrada.', 404);
  const r = {
    nome: e.nome, descricao: e.descricao, quantidade: e.quantidade, local: e.local, complemento: e.complemento,
    estado: e.estado, desfecho: e.desfecho, tentativas: e.tentativas, recebido_por: e.recebido_por, entregue_em: e.entregue_em,
    destino: e.lat != null && !e.ponto_aproximado ? { lat: e.lat, lng: e.lng } : null,
    a_caminho: false, previsao_s: null, chegada_min: null, paradas_antes: null, entregador: null, posicao: null,
  };
  if (e.estado === 'em_rota' && e.rota_id) {
    const rota = await detalheRota(q, e.rota_id);
    if (rota.estado === 'liberada') {
      const i = rota.paradas.findIndex((p) => p.local_id === e.local_id);
      r.a_caminho = true;
      r.previsao_s = rota.paradas[i]?.previsao_s ?? null;
      r.chegada_min = rota.paradas[i]?.chegada_min ?? null;
      r.paradas_antes = rota.paradas.slice(0, Math.max(0, i)).filter((p) => p.entregas.some((x) => x.estado === 'em_rota')).length;
      r.entregador = rota.entregador ? rota.entregador.trim().split(/\s+/)[0] : null;
      r.posicao = rota.posicao ? { lat: rota.posicao.lat, lng: rota.posicao.lng, em: rota.posicao.em } : null;
    }
  }
  return r;
}
