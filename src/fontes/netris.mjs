// Fonte NetRis: monta a lista do ano a partir dos exames solicitados por cada médico.
// É o mecanismo anual: roda uma vez, gera o arquivo, e a importação no painel aproveita os endereços que o
// cadastro já tem (quem recebeu no ano passado chega com o local preenchido).
//
// Uso:
//   npm run netris:ranking -- --inicio 2025-11-27 --fim 2026-11-26 --top 300 --saida dados/lista-2026.csv
// Opções: --coleta <pasta> (onde ficam os dias já baixados; padrão dados/netris/<inicio>_<fim>)
//         --regras <arquivo.json> (troca as regras de contagem abaixo)
//
// Só leitura no NetRis. De cada atendimento ficam guardados o solicitante, a situação, a modalidade e o dia:
// nenhum dado de identificação de paciente é gravado.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { chave } from '../texto.js';

const arg = (nome, padrao) => { const i = process.argv.indexOf(`--${nome}`); return i > 0 ? process.argv[i + 1] : padrao; };
const inicio = arg('inicio'), fim = arg('fim'), top = Number(arg('top', 300));
if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(fim ?? '')) {
  console.error('Informe o período: --inicio AAAA-MM-DD --fim AAAA-MM-DD');
  process.exit(1);
}
const pastaColeta = path.resolve(arg('coleta', `dados/netris/${inicio}_${fim}`));
const saida = path.resolve(arg('saida', `dados/lista-${fim.slice(0, 4)}.csv`));

// Regras de contagem (as que valeram na lista de 2026 da IMAGO). Trocáveis por --regras.
const REGRAS = {
  // situações em que o paciente não foi atendido: marcado, a confirmar, confirmado, a autorizar, transferências, contatar
  situacoes_nao_atendido: [1, 2, 3, 4, 29, 31, 35],
  // modalidades que não são exame
  modalidades_fora: ['ANESTESIA', 'RETORNO - MAPA', 'RETORNO - HOLTER'],
  // cadastros genéricos que não são um médico
  nomes_genericos: ['NAO INFORMADO', 'TRANSICAO', 'SEM SOLICITANTE'],
  ...(arg('regras') ? JSON.parse(readFileSync(arg('regras'), 'utf8')) : {}),
};

// ── 1. Coleta, dia a dia (retomável: dia já baixado é pulado) ────────────────
const dias = [];
for (let d = new Date(inicio + 'T00:00:00Z'); d <= new Date(fim + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) dias.push(d.toISOString().slice(0, 10));
mkdirSync(pastaColeta, { recursive: true });
const faltam = dias.filter((d) => !existsSync(path.join(pastaColeta, `${d}.json`)));
if (faltam.length) {
  const { NETRIS_BASE_URL: BASE, NETRIS_TOKEN: TOKEN, NETRIS_FILIAL_ID: FILIAL } = process.env;
  if (!BASE || !TOKEN || !FILIAL) { console.error('Faltam NETRIS_BASE_URL, NETRIS_TOKEN e NETRIS_FILIAL_ID no .env.'); process.exit(1); }
  console.log(`Baixando ${faltam.length} dia(s) do NetRis...`);
  const txt = (v) => (v == null ? null : String(v).trim() || null);
  const lista = (raw) => (Array.isArray(raw) ? raw : ['aaData', 'content', 'data', 'items', 'result'].map((k) => raw?.[k]).find(Array.isArray) ?? []);
  async function pagina(dia, n) {
    const [y, m, d] = dia.split('-');
    const p = new URLSearchParams({ filialId: FILIAL, limit: '100', page: String(n), dataInicial: `${d}/${m}/${y}`, dataFinal: `${d}/${m}/${y}` });
    let erro;
    for (let tentativa = 1; tentativa <= 4; tentativa++) {
      try {
        const r = await fetch(`${BASE}/netris/api/atendimentos?${p}`, { headers: { 'Content-Type': 'application/json', Authorization: TOKEN }, signal: AbortSignal.timeout(40_000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return lista(await r.json());
      } catch (e) { erro = e; await new Promise((ok) => setTimeout(ok, 2000 * tentativa)); }
    }
    throw new Error(`${dia}, página ${n}: ${erro.message}`);
  }
  const fila = [...faltam];
  let feitos = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (fila.length) {
      const dia = fila.shift();
      const linhas = [];
      for (let n = 1; n <= 100; n++) {
        const itens = await pagina(dia, n);
        for (const r of itens) linhas.push({ id: r.idAtendimentoProcedimento ?? null, at: r.idAtendimento ?? null, solId: r.idMedicoSolicitante ?? null, solNome: txt(r.nomeMedicoSolicitante), solCrm: txt(r.crmMedicoSolicitante), solUf: txt(r.crmEstadoMedicoSolicitante), sit: r.idSituacao ?? null, mod: txt(r.descricaoModalidade) });
        if (itens.length < 100) break;
      }
      writeFileSync(path.join(pastaColeta, `${dia}.json`), JSON.stringify(linhas));
      if (++feitos % 30 === 0) console.log(`  ${feitos} de ${faltam.length} dias`);
    }
  }));
}

// ── 2. Ranking ──────────────────────────────────────────────────────────────
const regs = [], vistos = new Set();
for (const dia of dias) for (const r of JSON.parse(readFileSync(path.join(pastaColeta, `${dia}.json`), 'utf8'))) {
  if (r.id != null) { if (vistos.has(r.id)) continue; vistos.add(r.id); }
  regs.push(r);
}
const naoAtendido = new Set(REGRAS.situacoes_nao_atendido), foraMod = new Set(REGRAS.modalidades_fora), genericos = new Set(REGRAS.nomes_genericos);
const atendidos = regs.filter((r) => !foraMod.has(r.mod) && !naoAtendido.has(r.sit));
const crmNum = (c) => (c ?? '').replace(/\D/g, '').replace(/^0+/, '');

const cad = new Map();
let semMedico = 0;
for (const r of atendidos) {
  const k = chave(r.solNome);
  if (r.solId == null || !k || genericos.has(k)) { semMedico++; continue; }
  const e = cad.get(r.solId) ?? { id: r.solId, nome: r.solNome, k, crm: crmNum(r.solCrm), uf: r.solUf ?? '', n: 0, pedidos: new Set() };
  e.n++;
  if (r.at != null) e.pedidos.add(r.at);
  cad.set(r.solId, e);
}
// Unifica cadastros do mesmo médico: mesmo nome, ou mesmo CRM/UF com nomes compatíveis.
const pai = new Map([...cad.keys()].map((id) => [id, id]));
const raiz = (x) => { while (pai.get(x) !== x) { pai.set(x, pai.get(pai.get(x))); x = pai.get(x); } return x; };
const unir = (a, b) => { const ra = raiz(a), rb = raiz(b); if (ra !== rb) pai.set(ra, rb); };
const COMUNS = new Set(['DE', 'DA', 'DO', 'DOS', 'DAS', 'E', 'SILVA', 'SANTOS', 'MARIA', 'COSTA', 'OLIVEIRA', 'SOUSA', 'SOUZA', 'LIMA', 'JOSE', 'ANA', 'FILHO', 'NETO', 'JUNIOR', 'JR']);
function compativeis(a, b) {
  const ta = a.split(' '), tb = new Set(b.split(' ').filter((t) => t.length >= 4 && !COMUNS.has(t)));
  return ta[0] === b.split(' ')[0] || ta.some((t) => tb.has(t));
}
const porNome = new Map(), porCrm = new Map();
for (const e of cad.values()) {
  (porNome.get(e.k) ?? porNome.set(e.k, []).get(e.k)).push(e);
  if (e.crm) { const c = `${e.crm}/${e.uf}`; (porCrm.get(c) ?? porCrm.set(c, []).get(c)).push(e); }
}
for (const l of porNome.values()) for (let i = 1; i < l.length; i++) unir(l[0].id, l[i].id);
for (const l of porCrm.values()) for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) if (compativeis(l[i].k, l[j].k)) unir(l[i].id, l[j].id);

const grupos = new Map();
for (const e of cad.values()) {
  const g = grupos.get(raiz(e.id)) ?? { exames: 0, pedidos: 0, principal: e };
  g.exames += e.n; g.pedidos += e.pedidos.size;
  if (e.n > g.principal.n) g.principal = e;
  grupos.set(raiz(e.id), g);
}
const ranking = [...grupos.values()].sort((a, b) => b.exames - a.exames || a.principal.k.localeCompare(b.principal.k));

// ── 3. Arquivo de importação ────────────────────────────────────────────────
const cel = (v) => { const s = String(v ?? ''); return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const linhas = [['nome', 'documento', 'posicao', 'pontos', 'origem'].join(';')];
ranking.slice(0, top).forEach((g, i) => linhas.push([g.principal.nome.toUpperCase().replace(/\s+/g, ' ').trim(), g.principal.crm ? `${g.principal.crm}/${g.principal.uf}` : '', i + 1, g.exames, `Ranking NetRis ${inicio} a ${fim}`].map(cel).join(';')));
mkdirSync(path.dirname(saida), { recursive: true });
writeFileSync(saida, '﻿' + linhas.join('\r\n') + '\r\n', 'utf8');

const pct = (n, d) => `${((100 * n) / d).toFixed(1)}%`;
console.log(`Período ${inicio} a ${fim}: ${regs.length} registros, ${atendidos.length} exames atendidos.`);
console.log(`Sem médico identificado: ${semMedico} (${pct(semMedico, atendidos.length)}). Médicos distintos: ${ranking.length}.`);
console.log(`Corte do top ${top}: ${ranking[Math.min(top, ranking.length) - 1]?.exames ?? 0} exames.`);
console.log(`Arquivo para importar no painel: ${saida}`);
console.log('Revise antes de importar: o mesmo médico pode estar em dois cadastros do NetRis com nome e CRM diferentes.');
