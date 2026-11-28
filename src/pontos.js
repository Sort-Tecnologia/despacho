// Busca dos pontos no mapa em segundo plano. Depois de importar uma lista, cada local que tem endereço escrito e
// ainda não tem ponto é procurado, um por vez (o serviço de busca pede uma consulta por segundo). Quem importou
// não espera: o painel acompanha o andamento. Quando pedido, as rotas são montadas assim que a busca termina.
// O andamento fica na memória do processo: se o servidor reiniciar no meio, basta pedir a busca de novo.
import { comConta } from './banco.js';
import * as R from './regras.js';
import { publicar } from './aovivo.js';
import { buscarPonto, buscaLigada } from './enderecos.js';

const trabalhos = new Map(); // "conta:operação" → andamento
const chaveDe = (conta, op) => `${conta}:${op}`;

/** O andamento da busca de uma operação, do jeito que o painel mostra. null se nunca houve busca. */
export function andamento(conta, op) {
  const t = trabalhos.get(chaveDe(conta, op));
  if (!t) return null;
  const { promessa: _p, montar: _m, ...visivel } = t;
  return { ...visivel, vai_montar: !!t.montar };
}

/**
 * Começa a busca (ou acrescenta o pedido de montar rotas a uma busca já em curso).
 * @param montar  { dia, saida_min, max_entregas } para montar as rotas ao terminar, ou null
 */
export function procurarPontos(conta, op, montar = null) {
  const chave = chaveDe(conta, op), atual = trabalhos.get(chave);
  if (atual?.estado === 'procurando') { if (montar) atual.montar = montar; return atual; }
  const t = { estado: 'procurando', total: 0, feitos: 0, exatos: 0, aproximados: 0, nao_achados: [], sem_endereco: 0, montar, rotas: null, aviso: null };
  trabalhos.set(chave, t);
  t.promessa = rodar(conta, op, t)
    .catch((e) => { t.aviso = e.message; console.error('[pontos]', op, e.message); })
    .finally(() => { t.estado = 'pronto'; publicar(conta, { tipo: 'rotas' }); });
  return t;
}
/** Para os testes: espera as buscas em curso terminarem. */
export const buscasEmCurso = () => Promise.all([...trabalhos.values()].map((t) => t.promessa));

async function rodar(conta, op, t) {
  const { locais, partida, sem } = await comConta(conta, (q) => R.locaisParaProcurar(q, op));
  t.total = locais.length;
  t.sem_endereco = sem;
  if (locais.length && !buscaLigada()) t.aviso = 'A busca de endereços está desligada neste servidor.';
  for (const l of locais) {
    const p = await buscarPonto({ endereco: l.endereco, cidade: l.cidade || partida?.cidade || '', perto: partida });
    if (p) {
      await comConta(conta, (q) => R.marcarPontoAchado(q, l.id, p));
      if (p.aproximado) t.aproximados++; else t.exatos++;
    } else t.nao_achados.push(l.nome);
    t.feitos++;
  }
  if (t.montar) {
    try {
      const r = await comConta(conta, (q) => R.criarRotasAutomaticas(q, op, { ...t.montar, incluir_a_confirmar: false }));
      t.rotas = { quantas: r.rotas.length, entregas: r.rotas.reduce((s, x) => s + x.entregas, 0), fora: r.entregas_fora };
    } catch (e) {
      if (!(e instanceof R.Recusa)) throw e;
      t.aviso = `As rotas não foram montadas: ${e.message}`;
    }
  }
}
