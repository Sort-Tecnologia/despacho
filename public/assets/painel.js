// Painel do Vapt: Início (o que falta fazer), Entregas, Locais e Rotas.
import { api, el, recado, agir, dataBR, horaBR, plural, situacao, DESFECHOS, lerCoordenada, linksGoogle, kmTexto, tempoTexto, haQuanto, distanciaTexto, horaMin, minDaHora, horariosTexto, icone, distanciaKm } from '/assets/comum.js';

const E = { ops: [], op: null, aba: 'inicio', filtro: '', busca: '', filtroLocais: 'com', rota: null, vistas: {}, aoPosicao: null };
const tela = document.getElementById('tela');
const gavetaRaiz = document.getElementById('gaveta-raiz');
const L = window.L;

// ── moldura ─────────────────────────────────────────────────────────────────
function abrirGaveta(titulo, corpo) {
  fecharGaveta();
  const fundo = el('div.fundo-gaveta', { onclick: fecharGaveta });
  const g = el('aside.gaveta', { role: 'dialog', 'aria-label': titulo },
    el('div.entre', el('h2', titulo), el('button.liso', { onclick: fecharGaveta, 'aria-label': 'Fechar' }, 'Fechar')), corpo);
  gavetaRaiz.append(fundo, g);
  return g;
}
function fecharGaveta() { gavetaRaiz.replaceChildren(); }
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') fecharGaveta(); });

function irPara(aba, extra = {}) {
  Object.assign(E, { aba, rota: null, aoPosicao: null }, extra);
  for (const b of document.querySelectorAll('#abas button')) b.setAttribute('aria-selected', String(b.dataset.aba === aba));
  desenhar();
}
const desenhar = () => agir(null, async () => {
  if (!(E.aba === 'rotas' && E.op)) tela.className = '';
  if (!E.op) return telaSemOperacao();
  await ({ inicio: telaInicio, entregas: telaEntregas, locais: telaLocais, rotas: telaRotas, resultados: telaResultados })[E.aba]();
});
const campo = (rotulo, entrada) => el('div.campo', el('label', rotulo), entrada);

async function carregarOperacoes(escolher) {
  E.ops = await api('/api/operacoes');
  const guardada = Number(localStorage.getItem('despacho.op'));
  E.op = escolher ?? (E.ops.find((o) => o.id === guardada) ?? E.ops[0])?.id ?? null;
  const sel = document.getElementById('operacao');
  sel.replaceChildren(...E.ops.map((o) => el('option', { value: o.id, selected: o.id === E.op }, o.nome)));
  sel.hidden = !E.ops.length;
}
document.getElementById('operacao').addEventListener('change', (ev) => { E.op = Number(ev.target.value); localStorage.setItem('despacho.op', E.op); irPara('inicio'); });
document.getElementById('abas').addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) irPara(b.dataset.aba, { filtro: '', busca: '' }); });
const sair = async () => { await api('/api/sair', { metodo: 'POST' }); location.href = '/entrar'; };
document.getElementById('nova-operacao').addEventListener('click', () => gavetaNovaOperacao());

function gavetaNovaOperacao() {
  const nome = el('input', { placeholder: 'Ex.: Vinhos 2026', maxlength: 80 });
  const criar = el('button.principal', { onclick: () => agir(criar, async () => {
    const o = await api('/api/operacoes', { metodo: 'POST', corpo: { nome: nome.value } });
    fecharGaveta();
    await carregarOperacoes(o.id);
    localStorage.setItem('despacho.op', o.id);
    irPara('inicio');
  }) }, 'Criar');
  abrirGaveta('Nova operação', el('div', el('p.suave', { style: 'margin-bottom:14px' }, 'Uma operação é um conjunto de entregas: a campanha de um ano, por exemplo.'), campo('Nome', nome), criar));
  nome.focus();
}
function telaSemOperacao() {
  tela.replaceChildren(el('div.cartao.pilha', el('h1', 'Comece criando a primeira operação'),
    el('p.suave', 'Uma operação reúne as entregas de uma campanha. Depois de criar, você importa a lista de destinatários.'),
    el('div', el('button.principal', { onclick: gavetaNovaOperacao }, 'Criar operação'))));
}

// ── Início ──────────────────────────────────────────────────────────────────
// O painel também se instala no celular (abre em tela cheia, com ícone "Vapt Central"). No Android e no computador o
// navegador oferece a instalação e o cartão mostra o botão; no iPhone não há convite, então o cartão ensina o
// caminho. Já instalado, o cartão some.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { /* sem service worker: só não instala em alguns navegadores */ });
const painelInstalado = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let conviteInstalar = null;
addEventListener('beforeinstallprompt', (ev) => { ev.preventDefault(); conviteInstalar = ev; if (E.aba === 'inicio') desenhar(); });
addEventListener('appinstalled', () => { conviteInstalar = null; if (E.aba === 'inicio') desenhar(); });
function cartaoInstalar() {
  if (painelInstalado() || localStorage.getItem('despacho.instalar.fechado')) return null;
  const celular = matchMedia('(pointer: coarse)').matches;
  const iphone = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const fechar = el('button.liso.suave.pequeno', { onclick: (ev) => { localStorage.setItem('despacho.instalar.fechado', '1'); ev.currentTarget.closest('.cartao').remove(); } }, 'Agora não');
  const texto = conviteInstalar ? 'O painel fica na tela inicial com o nome "Vapt Central" e abre direto, sem barra do navegador.'
    : iphone ? 'No Safari, toque em Compartilhar (o quadrado com a seta para cima) e depois em "Adicionar à Tela de Início".'
    : celular ? 'No menu do navegador (os três pontinhos), toque em "Instalar aplicativo" ou "Adicionar à tela inicial".'
    : `Abra ${location.origin}/instalar no celular: a página mostra o passo a passo do Android e do iPhone.`;
  return el('div.cartao.pilha', { style: 'margin-top:8px' },
    el('div.entre', el('h3', 'Painel no celular'), fechar),
    el('p.suave.pequeno', texto),
    conviteInstalar ? el('div', el('button.principal', { onclick: async () => { conviteInstalar.prompt(); await conviteInstalar.userChoice; conviteInstalar = null; desenhar(); } }, icone('celular'), 'Instalar painel')) : null,
    el('p.suave.pequeno', 'Quem também entrega usa o aplicativo de entregador (Rotas → Entregadores → Aplicativo), que se instala separado, com o nome "Entregas".'));
}

async function telaInicio() {
  const r = await api(`/api/operacoes/${E.op}/resumo`);
  const n = r.entregas, validas = n.total - n.canceladas;
  const naRua = r.rotas.abertas ? (await api(`/api/operacoes/${E.op}/rotas`)).filter((x) => x.estado === 'liberada') : [];
  const comAlerta = naRua.filter((x) => alertasDaRota(x).length).length;
  E.naRua = naRua.length > 0;
  if (!n.total) {
    return tela.replaceChildren(el('div.pilha', el('h1', r.operacao.nome), cartaoImportar('Esta operação ainda não tem entregas. Importe a lista para começar.')));
  }
  const pct = validas ? Math.round((100 * n.entregues) / validas) : 0;
  const passo = (num, texto, acao, rotulo) => el('button.passo' + (num ? '' : '.feito'), { onclick: num ? acao : null, disabled: !num },
    el('span.n.num', num), el('span', texto), num ? el('span.seta', rotulo + ' →') : el('span.seta', 'feito'));
  tela.replaceChildren(el('div.pilha',
    el('h1', r.operacao.nome),
    el('div.cartao.resumo',
      el('div.anel', { style: `--p:${pct}`, role: 'img', 'aria-label': `${pct}% entregue` }, el('div', el('div', el('b.num', `${pct}%`), el('span.suave.pequeno', `${n.entregues} de ${validas}`)))),
      el('div.grade',
        el('div', el('div.numero.num', n.em_rota), el('div.suave', 'em rota')),
        el('div', el('div.numero.num', n.pendentes), el('div.suave', 'aguardando')),
        el('div', el('div.numero.num', n.falharam), el('div.suave', 'não entregues')))),
    naRua.length ? el('button.passo', { onclick: () => irPara('rotas') }, el('span.n.num', naRua.length),
      el('span', naRua.length === 1 ? 'rota na rua' : 'rotas na rua', comAlerta ? el('span.etiqueta.erro', { style: 'margin-left:10px' }, `${comAlerta} com alerta`) : el('span.etiqueta.ok', { style: 'margin-left:10px' }, 'dentro do previsto')),
      el('span.seta', 'Acompanhar →')) : null,
    el('h2', { style: 'margin-top:8px' }, 'O que falta fazer'),
    passo(n.sem_local, n.sem_local === 1 ? 'entrega sem local definido' : 'entregas sem local definido', () => irPara('entregas', { filtro: 'sem_local' }), 'Definir'),
    passo(r.locais.sem_ponto, r.locais.sem_ponto === 1 ? 'local sem ponto no mapa' : 'locais sem ponto no mapa', () => irPara('locais', { filtroLocais: 'sem_ponto' }), 'Marcar'),
    passo(n.prontas, n.prontas === 1 ? 'entrega pronta para sair' : 'entregas prontas para sair', () => irPara('rotas', { nova: true }), 'Montar rotas'),
    n.com_tentativa ? el('p.aviso', `${plural(n.com_tentativa, 'entrega voltou', 'entregas voltaram')} de uma tentativa sem sucesso e ${n.com_tentativa === 1 ? 'aguarda' : 'aguardam'} nova rota.`) : null,
    cartaoInstalar(),
    el('div', { style: 'margin-top:18px;display:flex;justify-content:flex-end;gap:4px;flex-wrap:wrap' },
      r.rotas.total || n.entregues || n.falharam || n.com_tentativa ? el('button.liso.suave', { onclick: () => gavetaRecomecar(r.operacao) }, 'Recomeçar esta operação...') : null,
      el('button.liso.suave', { onclick: () => gavetaApagar(r.operacao) }, 'Apagar esta operação...'))));
}

/**
 * Volta a operação ao começo: serve para limpar os testes antes da entrega de verdade. Desfaz as rotas e apaga os
 * registros de entrega. É pesado e não tem volta, por isso pede o nome da operação escrito.
 */
/** Apaga a operação inteira. Pede o nome escrito; opcionalmente leva junto o cadastro que só existia por ela. */
function gavetaApagar(op) {
  const cadastro = el('input', { type: 'checkbox' });
  const nome = el('input', { placeholder: op.nome, autocomplete: 'off' });
  const fazer = el('button.perigo', { onclick: () => agir(fazer, async () => {
    const x = await api(`/api/operacoes/${op.id}/apagar`, { metodo: 'POST', corpo: { nome: nome.value, cadastro: cadastro.checked } });
    fecharGaveta();
    recado(`"${x.nome}" apagada: ${plural(x.entregas, 'entrega', 'entregas')}, ${plural(x.rotas, 'rota', 'rotas')}${cadastro.checked ? `, ${plural(x.destinatarios, 'destinatário', 'destinatários')} e ${plural(x.locais, 'local', 'locais')} do cadastro` : ''}.`);
    localStorage.removeItem('despacho.op');
    await carregarOperacoes();
    irPara('inicio');
  }) }, 'Apagar a operação');
  abrirGaveta('Apagar a operação', el('div.pilha',
    el('p', `Apaga "${op.nome}" inteira: as entregas, as rotas e os registros. Os links de rota já enviados param de funcionar.`),
    el('label.linha', { style: 'margin:0;font-size:15px;color:var(--tinta);flex-wrap:nowrap;align-items:flex-start' }, cadastro,
      el('span', 'Apagar também os destinatários e os locais que só existem por causa desta operação (o local de partida e os favoritos ficam)')),
    el('p.aviso.erro', 'Não tem volta.'),
    campo(`Para confirmar, escreva o nome da operação: ${op.nome}`, nome), el('div', fazer)));
}

function gavetaRecomecar(op) {
  const enderecos = el('input', { type: 'checkbox' });
  const nome = el('input', { placeholder: op.nome, autocomplete: 'off' });
  const fazer = el('button.perigo', { onclick: () => agir(fazer, async () => {
    const x = await api(`/api/operacoes/${op.id}/recomecar`, { metodo: 'POST', corpo: { nome: nome.value, enderecos: enderecos.checked } });
    fecharGaveta();
    recado(`Operação recomeçada: ${plural(x.rotas, 'rota desfeita', 'rotas desfeitas')}, ${plural(x.registros, 'registro apagado', 'registros apagados')}${x.enderecos ? `, ${plural(x.enderecos, 'endereço voltou', 'endereços voltaram')} para "a confirmar"` : ''}.`);
    irPara('inicio');
  }) }, 'Recomeçar a operação');
  abrirGaveta('Recomeçar a operação', el('div.pilha',
    el('p', 'Para limpar os testes antes da entrega de verdade. A lista de destinatários, os locais e os pontos no mapa ficam como estão.'),
    el('div.lista', el('div.item', el('div.corpo', el('div.titulo', 'Todas as rotas são desfeitas'), el('div.sub', 'As entregas voltam para a fila. Os links de rota já enviados param de funcionar.'))),
      el('div.item', el('div.corpo', el('div.titulo', 'Os registros de entrega são apagados'), el('div.sub', 'Entregue, ausente, mudou de endereço: tudo volta a "pendente".')))),
    el('label.linha', { style: 'margin:0;font-size:15px;color:var(--tinta);flex-wrap:nowrap;align-items:flex-start' }, enderecos, el('span', 'Voltar também os endereços para "a confirmar" (para refazer a confirmação por telefone)')),
    el('p.aviso.erro', 'Não tem volta. Não use com a entrega de verdade em andamento.'),
    campo(`Para confirmar, escreva o nome da operação: ${op.nome}`, nome), el('div', fazer)));
}

/**
 * Mostra o andamento da busca dos endereços no mapa (ela roda no servidor, depois da importação) e, no fim, o que
 * foi achado, o que ficou de fora e as rotas montadas. Para de olhar sozinha quando a caixa sai da tela.
 */
function acompanharPontos(caixa) {
  const op = E.op;
  const olhar = async () => {
    if (!caixa.isConnected || op !== E.op) return;
    const t = await api(`/api/operacoes/${op}/pontos`).catch(() => null);
    if (!t) return setTimeout(olhar, 3000);
    if (t.estado === 'procurando') {
      caixa.replaceChildren(el('div.pilha', { style: 'gap:8px' },
        el('p', t.total ? `Procurando os endereços no mapa: ${t.feitos} de ${t.total}` : 'Preparando a busca dos endereços no mapa...'),
        el('div.barra', el('i', { style: `width:${t.total ? (100 * t.feitos) / t.total : 0}%;background:var(--marca)` })),
        el('p.suave.pequeno', t.vai_montar ? 'As rotas são montadas assim que a busca terminar. Pode fechar esta janela: o serviço continua.' : 'Pode fechar esta janela: a busca continua.')));
      return setTimeout(olhar, 1500);
    }
    if (t.estado !== 'pronto') return caixa.replaceChildren();
    const achados = t.exatos + t.aproximados;
    caixa.replaceChildren(el('div.pilha', { style: 'gap:10px' },
      t.total ? el('p', `${achados} de ${plural(t.total, 'endereço', 'endereços')} no mapa${t.aproximados ? ` (${t.aproximados} só pela rua, sem a porta exata: o entregador navega pelo endereço escrito)` : ''}.`) : null,
      t.nao_achados.length ? el('p.aviso', `Não ${t.nao_achados.length === 1 ? 'foi achado' : 'foram achados'}: ${t.nao_achados.slice(0, 6).join('; ')}${t.nao_achados.length > 6 ? ` e mais ${t.nao_achados.length - 6}` : ''}. Marque o ponto em Locais.`) : null,
      t.sem_endereco ? el('p.suave.pequeno', `${plural(t.sem_endereco, 'local sem endereço escrito não foi procurado', 'locais sem endereço escrito não foram procurados')}.`) : null,
      t.rotas ? el('p.aviso.ok', `${plural(t.rotas.quantas, 'rota montada', 'rotas montadas')} com ${plural(t.rotas.entregas, 'entrega', 'entregas')}${t.rotas.fora ? `; ${plural(t.rotas.fora, 'entrega ficou', 'entregas ficaram')} de fora por falta de ponto` : ''}.`) : null,
      t.aviso ? el('p.aviso', t.aviso) : null,
      el('div.linha',
        t.rotas ? el('button.principal', { onclick: () => { fecharGaveta(); irPara('rotas'); } }, 'Ver as rotas') : null,
        t.nao_achados.length ? el('button', { onclick: () => { fecharGaveta(); irPara('locais', { filtroLocais: 'sem_ponto' }); } }, 'Ver os locais sem ponto') : null,
        !t.rotas && !t.nao_achados.length ? el('button', { onclick: () => { fecharGaveta(); irPara('inicio'); } }, 'Continuar') : null)));
    if (gavetaRaiz.contains(caixa)) desenhar(); // atualiza a tela de trás sem mexer na gaveta
  };
  olhar();
}

/**
 * O texto do arquivo, com os acentos certos. O Excel em português salva "CSV" na codificação antiga do Windows;
 * quando o arquivo não é UTF-8 válido, é lido nela.
 */
async function textoDoArquivo(arquivo) {
  const bytes = await arquivo.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

/** Modelo da planilha de importação, com as duas formas de dar o lugar (endereço ou coordenada). */
function baixarModelo() {
  const linhas = ['nome;crm;local;endereco;complemento;cidade;coordenadas',
    'Dra. Ana Exemplo;1234;Clínica Exemplo;Rua Exemplo, 100;Sala 201;Campina Grande;"-7.2306, -35.8811"',
    'Dr. Bruno Exemplo;5678;Clínica Exemplo;Rua Exemplo, 100;Sala 305;Campina Grande;"-7.2306, -35.8811"',
    'Dr. Carlos Exemplo;;Hospital Exemplo;Av. Exemplo, 500;;Campina Grande;'];
  const a = el('a', { href: URL.createObjectURL(new Blob(['\ufeff' + linhas.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' })), download: 'Vapt - modelo da lista.csv' });
  document.body.append(a); a.click(); a.remove();
}

function cartaoImportar(texto) {
  const arquivo = el('input', { type: 'file', accept: '.csv,text/csv' });
  const saida = el('div.pilha'), busca = el('div');
  // montar as rotas sozinho: a saída sugerida é daqui a pouco, para a previsão de chegada fazer sentido hoje
  const daquiAPouco = new Date(Date.now() + 20 * 60_000);
  const montar = el('input', { type: 'checkbox', checked: true });
  const dia = el('input', { type: 'date', value: hojeLocal() });
  const sai = el('input', { type: 'time', value: horaMin(Math.min(1430, Math.ceil((daquiAPouco.getHours() * 60 + daquiAPouco.getMinutes()) / 10) * 10)) });
  const max = el('input', { type: 'number', min: 1, max: 500, value: 30 });
  const plano = el('div.linha', { style: 'align-items:flex-end' }, el('div.cresce', campo('Dia', dia)), el('div.cresce', campo('Saída às', sai)), el('div.cresce', campo('Entregas por rota', max)));
  montar.addEventListener('change', () => { plano.hidden = !montar.checked; });
  const enviar = el('button.principal', { onclick: () => agir(enviar, async () => {
    if (!arquivo.files[0]) throw new Error('Escolha o arquivo.');
    const corpo = { csv: await textoDoArquivo(arquivo.files[0]) };
    if (montar.checked) corpo.montar = { dia: dia.value, saida_min: minDaHora(sai.value) ?? 480, max_entregas: Number(max.value) };
    const r = await api(`/api/operacoes/${E.op}/importar`, { metodo: 'POST', corpo });
    const lista = (nomes) => nomes.slice(0, 5).join(', ') + (nomes.length > 5 ? ` e mais ${nomes.length - 5}` : '');
    saida.replaceChildren(el('p.aviso.ok', `${plural(r.entregas, 'entrega criada', 'entregas criadas')}. ${r.destinatarios_novos} destinatários novos, ${r.locais_novos} locais novos${r.com_ponto ? `, ${r.com_ponto} com o ponto exato da planilha` : ''}${r.com_endereco_do_cadastro ? `, ${r.com_endereco_do_cadastro} com endereço aproveitado do cadastro` : ''}${r.sem_local ? `, ${r.sem_local} sem local` : ''}${r.ja_estavam ? `, ${r.ja_estavam} já estavam na lista` : ''}.`),
      r.coordenada_invalida?.length ? el('p.aviso', `Coordenada que não deu para ler (o endereço escrito, se houver, vai para a busca no mapa): ${lista(r.coordenada_invalida)}.`) : null,
      r.coordenada_conflito?.length ? el('p.aviso', `Mesmo local com outro ponto na planilha (valeu o primeiro): ${lista(r.coordenada_conflito)}.`) : null,
      busca);
    await carregarOperacoes(E.op);
    if (r.procurando) acompanharPontos(busca); else setTimeout(desenhar, 1800);
  }) }, 'Importar');
  return el('div.cartao.pilha', el('h2', 'Importar lista'), el('p.suave', texto),
    el('p.suave.pequeno', 'Arquivo CSV. Basta a coluna "nome" e o lugar: "endereco" (o sistema procura no mapa) ou a coordenada exata, em "lat" e "lng" ou numa coluna "coordenadas" do jeito que o Google Maps copia (-7.2306, -35.8811). Com coordenada, o ponto entra exato e não passa pela busca. "local" junta quem recebe no mesmo prédio numa parada só. Outras colunas aceitas: crm, telefone, complemento, bairro, cidade, quantidade, descricao, observacao.'),
    el('div.linha', arquivo, el('button.liso', { onclick: baixarModelo }, icone('baixar'), 'Baixar modelo')),
    el('label.linha', { style: 'margin:0;font-size:15px;color:var(--tinta);flex-wrap:nowrap;align-items:flex-start' }, montar, el('span', 'Montar as rotas sozinho quando os endereços estiverem no mapa')),
    plano, el('div', enviar), saida);
}

// ── Entregas ────────────────────────────────────────────────────────────────
const FILTROS = [['', 'Todas'], ['sem_endereco', 'Sem endereço'], ['mudou', 'Mudou de endereço'], ['pronta', 'Prontas'], ['em_rota', 'Em rota'], ['entregue', 'Entregues'], ['falhou', 'Não entregues']];

async function telaEntregas() {
  const p = new URLSearchParams();
  if (['sem_local', 'sem_ponto', 'sem_endereco', 'mudou', 'pronta'].includes(E.filtro)) p.set('pendencia', E.filtro);
  else if (E.filtro) p.set('estado', E.filtro);
  if (E.busca) p.set('busca', E.busca);
  const lista = await api(`/api/operacoes/${E.op}/entregas?${p}`);
  const busca = el('input', { type: 'search', placeholder: 'Buscar por nome, CRM, local ou endereço', value: E.busca, 'aria-label': 'Buscar' });
  let espera;
  busca.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(() => { E.busca = busca.value; telaEntregas().then(() => { const b = tela.querySelector('input[type=search]'); b.focus(); b.setSelectionRange(b.value.length, b.value.length); }); }, 300); });
  tela.replaceChildren(el('div.pilha',
    el('div.entre', el('h1', 'Entregas'), el('div.linha', botaoPlanilha(),
      el('button', { onclick: () => abrirGaveta('Importar lista', cartaoImportar('As linhas de quem já está nesta operação são ignoradas.')) }, 'Importar lista'))),
    busca,
    el('div.filtros', FILTROS.map(([v, t]) => el('button', { 'aria-pressed': String(E.filtro === v), onclick: () => { E.filtro = v; telaEntregas(); } }, t))),
    el('p.suave.pequeno', plural(lista.length, 'entrega', 'entregas')),
    lista.length ? el('div.lista', lista.map(itemEntrega)) : el('div.lista', el('div.vazio', 'Nenhuma entrega com esse filtro.'))));
}
/**
 * Planilha (abre no Excel): situação, quem recebeu, quando, quem registrou. O menu baixa a operação inteira ou só
 * um recorte (faltam entregar, sem endereço, mudou de endereço...), com quantas entregas há em cada um.
 */
function botaoPlanilha() {
  const menu = el('div.menu-baixar', el('p.suave.pequeno', 'Carregando…'));
  const caixa = el('details.baixar', el('summary.botao', icone('baixar'), 'Baixar planilha'), menu);
  caixa.addEventListener('toggle', async () => {
    if (!caixa.open) return;
    try {
      const itens = await api(`/api/operacoes/${E.op}/situacoes`);
      menu.replaceChildren(...itens.map((s) => s.total
        ? el('a', { href: `/api/operacoes/${E.op}/planilha?situacao=${s.id}`, download: '', onclick: () => { caixa.open = false; } }, el('span', s.nome), el('b', String(s.total)))
        : el('span.vazia', el('span', s.nome), el('b', '0'))));
    } catch (e) { menu.replaceChildren(el('p.aviso', e.message)); }
  });
  return caixa;
}
document.addEventListener('click', (ev) => { for (const d of document.querySelectorAll('details.baixar[open]')) if (!d.contains(ev.target)) d.open = false; });

function itemEntrega(e) {
  const [texto, cor] = situacao(e);
  return el('button.item', { onclick: () => gavetaEntrega(e.id) },
    el('div.corpo', el('div.titulo', e.nome), el('div.sub', [e.local_nome ?? 'Sem local', e.complemento].filter(Boolean).join(' · ')),
      // o que o entregador anotou na rua (para onde mudou, onde entregou) aparece na própria lista
      e.observacao && e.desfecho && e.desfecho !== 'entregue' ? el('div.sub', { style: 'color:var(--alerta)' }, `${DESFECHOS[e.desfecho]}: ${e.observacao}`) : null,
      e.estado === 'entregue' && /Entregue em:/.test(e.observacao) ? el('div.sub', { style: 'color:var(--ok)' }, e.observacao) : null),
    el('span.etiqueta' + (cor ? '.' + cor : ''), e.estado === 'pendente' && e.desfecho === 'mudou_endereco' ? 'Mudou de endereço' : texto));
}

async function gavetaEntrega(id) {
  const [e, locais] = await Promise.all([api(`/api/entregas/${id}`), api(`/api/operacoes/${E.op}/locais`)]);
  const [texto, cor] = situacao(e);
  const salvar = (corpo, botao, depois = 'Salvo.') => agir(botao, async () => { await api(`/api/entregas/${id}`, { metodo: 'PATCH', corpo }); recado(depois); desenhar(); gavetaEntrega(id); });
  const pendente = e.estado === 'pendente';
  const aberta = pendente || e.estado === 'em_rota';

  // ── Onde entregar: uma busca só (local cadastrado, endereço no mapa ou CEP), o pino para conferir e a sala ──
  const complemento = el('input', { value: e.complemento, placeholder: 'Ex.: sala 1702, 17º andar', disabled: !pendente });
  const outros = e.enderecos.filter((x) => x.local_id !== e.local_id && x.estado !== 'falhou');
  const falhos = e.enderecos.filter((x) => x.estado === 'falhou');
  const localAtual = locais.find((l) => l.id === e.local_id);
  const favoritos = locais.filter((l) => l.favorito && l.id !== e.local_id).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  let escolha = null; // { local } (já cadastrado) ou { novo: { nome, endereco, cidade, lat, lng, aproximado } }
  let pinoMovido = null; // ponto marcado à mão para um local cadastrado sem ponto (ou para corrigir)
  const caixaEscolha = el('div');
  const resultados = el('div.busca-local-resultados');
  const procura = el('input', { type: 'search', placeholder: 'Clínica, prédio, rua e número ou CEP', disabled: !pendente, autocomplete: 'off' });
  const norm = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // o nome já é o endereço (local criado pela busca): embaixo fica só a cidade
  const rotuloLocal = (l) => [l.endereco !== l.nome ? l.endereco : '', l.cidade].filter(Boolean).join(' · ') || (l.endereco ? '' : 'Sem endereço escrito');

  // Próxima pendência de endereço: quem está sem local, ou num local sem ponto no mapa
  const irParaProxima = async () => {
    const faltam = await api(`/api/operacoes/${E.op}/entregas?pendencia=sem_endereco`);
    const prox = faltam.find((x) => x.id !== id);
    desenhar();
    if (prox) gavetaEntrega(prox.id); else { fecharGaveta(); recado('Todas as entregas têm endereço no mapa.'); }
  };
  const gravar = async () => {
    if (!escolha) throw new Error('Escolha um local ou endereço na busca.');
    if (escolha.local) {
      if (pinoMovido) await api(`/api/locais/${escolha.local.id}`, { metodo: 'PATCH', corpo: { lat: pinoMovido.lat, lng: pinoMovido.lng, ponto_aproximado: false } });
      await api(`/api/entregas/${id}`, { metodo: 'PATCH', corpo: { local_id: escolha.local.id, complemento: complemento.value } });
      return escolha.local.nome;
    }
    const n = { ...escolha.novo, ...(pinoMovido ? { lat: pinoMovido.lat, lng: pinoMovido.lng, aproximado: false } : {}) };
    n.nome = (caixaEscolha.querySelector('input[name=nome-local]')?.value || n.nome || n.endereco).trim();
    await api(`/api/entregas/${id}`, { metodo: 'PATCH', corpo: { novo_local: n, complemento: complemento.value } });
    return n.nome;
  };
  const bSalvarLocal = el('button.principal', { onclick: () => agir(bSalvarLocal, async () => { const nome = await gravar(); recado(`Local: ${nome}.`); desenhar(); gavetaEntrega(id); }) }, 'Salvar');
  const bProxima = el('button', { onclick: () => agir(bProxima, async () => { if (escolha) await gravar(); await irParaProxima(); }) }, 'Salvar e ir para a próxima sem endereço');

  // o escolhido, com o mapa: dá para arrastar o pino até a porta (ou marcar, se o local ainda não tem ponto)
  function mostrarEscolha() {
    pinoMovido = null;
    if (!escolha) { caixaEscolha.replaceChildren(); return; }
    const l = escolha.local, n = escolha.novo;
    const ponto = l ? (l.lat != null ? { lat: l.lat, lng: l.lng } : null) : { lat: n.lat, lng: n.lng };
    const aviso = el('p.pequeno.suave');
    const textoAviso = () => {
      if (pinoMovido) return 'Ponto ajustado à mão.';
      if (!ponto) return 'Este local ainda não tem ponto no mapa: toque no mapa onde ele fica.';
      if (l?.ponto_aproximado || n?.aproximado) return 'O mapa achou a rua, não a porta. Arraste o pino até o lugar certo, se souber.';
      return 'Confira o pino. Se não for ali, arraste até o lugar certo.';
    };
    aviso.textContent = textoAviso();
    const mapaCaixa = el('div.mapa.mapa-escolha');
    caixaEscolha.replaceChildren(el('div.cartao.escolha-local',
      el('div.entre', el('div', el('div.titulo', l ? l.nome : (n.nome || n.endereco)), el('div.sub', l ? rotuloLocal(l) : [n.endereco, n.cidade].filter(Boolean).join(' · '))),
        el('button.liso', { onclick: () => { escolha = null; mostrarEscolha(); procura.focus(); } }, 'Trocar')),
      n ? campo('Nome do local (clínica ou prédio; em branco fica o endereço)', el('input', { name: 'nome-local', value: n.nome || '', placeholder: n.endereco })) : null,
      mapaCaixa, aviso));
    const centro = ponto ? [ponto.lat, ponto.lng] : localAtual?.lat != null ? [localAtual.lat, localAtual.lng] : centroPadrao(locais) ?? [-7.22, -35.89];
    const m = mapaBase(mapaCaixa, centro, ponto ? 17 : 14);
    let marcador = null;
    const por = (p) => {
      if (marcador) marcador.remove();
      marcador = L.marker([p.lat, p.lng], { icon: pino('•'), draggable: true }).addTo(m);
      marcador.on('dragend', () => { const ll = marcador.getLatLng(); pinoMovido = { lat: ll.lat, lng: ll.lng }; aviso.textContent = textoAviso(); });
    };
    if (ponto) por(ponto);
    m.on('click', (ev) => { pinoMovido = { lat: ev.latlng.lat, lng: ev.latlng.lng }; por(pinoMovido); aviso.textContent = textoAviso(); });
    setTimeout(() => m.invalidateSize(), 50);
  }
  const escolherLocal = (l) => { escolha = { local: l }; resultados.replaceChildren(); procura.value = ''; mostrarEscolha(); };
  const escolherNovo = (n) => { escolha = { novo: n }; resultados.replaceChildren(); mostrarEscolha(); };

  // resultados: primeiro os locais já cadastrados (na hora, pelo nome ou endereço), depois o que o mapa achou
  let esperaMapa, pedido = 0;
  function listar() {
    const t = procura.value.trim();
    clearTimeout(esperaMapa);
    if (t.length < 2) { resultados.replaceChildren(); return; }
    const partes = norm(t).split(/[\s,]+/).filter(Boolean);
    const achados = locais.filter((l) => !l.partida && partes.every((p) => norm(`${l.nome} ${l.endereco} ${l.cidade}`).includes(p)))
      .sort((a, b) => (norm(b.nome).startsWith(partes[0]) - norm(a.nome).startsWith(partes[0])) || (b.favorito - a.favorito) || ((b.lat != null) - (a.lat != null)) || a.nome.localeCompare(b.nome, 'pt-BR'))
      .slice(0, 8);
    const blocoMapa = el('div', el('p.busca-local-titulo', 'No mapa'), el('p.suave.pequeno', 'Procurando…'));
    const colado = lerCoordenada(t);
    resultados.replaceChildren(...[
      achados.length ? el('p.busca-local-titulo', 'Já cadastrados') : null,
      ...achados.map((l) => el('button.item', { onclick: () => escolherLocal(l) },
        el('div.corpo', el('div.titulo', l.favorito ? '★ ' : '', l.nome), el('div.sub', rotuloLocal(l))),
        l.pendentes + l.em_rota + l.entregues ? el('span.etiqueta', plural(l.pendentes + l.em_rota + l.entregues, 'pessoa', 'pessoas')) : null,
        l.lat == null ? el('span.etiqueta.erro', 'Sem ponto') : null)),
      colado ? el('button.item', { onclick: () => escolherNovo({ nome: '', endereco: '', cidade: '', lat: colado.lat, lng: colado.lng, aproximado: false }) },
        el('div.corpo', el('div.titulo', 'Usar o ponto colado'), el('div.sub', `${colado.lat.toFixed(5)}, ${colado.lng.toFixed(5)}`))) : blocoMapa].filter(Boolean));
    if (colado) return;
    const vez = ++pedido;
    esperaMapa = setTimeout(async () => {
      try {
        const r = await api(`/api/enderecos/buscar?q=${encodeURIComponent(t)}&cidade=${encodeURIComponent(localAtual?.cidade || locais.find((l) => l.partida)?.cidade || '')}`);
        if (vez !== pedido) return;
        blocoMapa.replaceChildren(el('p.busca-local-titulo', 'No mapa'), ...(r.length ? r.map((x) => el('button.item', { onclick: () => escolherNovo({ nome: x.nome, endereco: x.endereco, cidade: x.cidade, lat: x.lat, lng: x.lng, aproximado: x.precisao !== 'exato' }) },
          el('div.corpo', el('div.titulo', x.nome ? `${x.nome} · ${x.endereco}` : x.endereco), el('div.sub', x.rotulo)),
          el('span.etiqueta' + (x.precisao === 'exato' ? '.ok' : '.alerta'), x.precisao === 'exato' ? 'Na porta' : 'Só a rua')))
          : [el('p.suave.pequeno', 'O mapa não achou. Tente rua e número, o CEP, ou cole um link do Google Maps.')]));
      } catch (err) { if (vez === pedido) blocoMapa.replaceChildren(el('p.aviso', err.message)); }
    }, 700);
  }
  procura.addEventListener('input', listar);
  procura.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); listar(); } });

  const usarFavorito = (l, botao) => agir(botao, async () => {
    await api(`/api/entregas/${id}`, { metodo: 'PATCH', corpo: { local_id: l.id, complemento: complemento.value } });
    recado(`Local: ${l.nome}.`);
    if (e.local_id == null) await irParaProxima(); else { desenhar(); gavetaEntrega(id); }
  });

  const desfecho = el('select', Object.entries(DESFECHOS).map(([v, t]) => el('option', { value: v }, t)));
  const recebido = el('input', { placeholder: 'Quem recebeu' });
  const obsDesfecho = el('input', { placeholder: 'Observação (opcional)' });
  const bDesfecho = el('button', { onclick: () => agir(bDesfecho, async () => {
    await api(`/api/entregas/${id}/desfecho`, { metodo: 'POST', corpo: { desfecho: desfecho.value, recebido_por: recebido.value, observacao: obsDesfecho.value } });
    recado('Resultado registrado.'); desenhar(); gavetaEntrega(id);
  }) }, 'Registrar');

  const quantidade = el('input', { type: 'number', min: 1, value: e.quantidade, style: 'max-width:110px' });
  const obs = el('textarea', { rows: 2 }, e.observacao);
  const bDetalhes = el('button', { onclick: () => salvar({ quantidade: Number(quantidade.value), observacao: obs.value }, bDetalhes) }, 'Salvar');

  const caixaAcompanhamento = el('div');
  const bAcompanhamento = el('button', { onclick: () => agir(bAcompanhamento, async () => {
    const { link } = await api(`/api/entregas/${id}/acompanhamento`, { metodo: 'POST' });
    const campoLink = el('input', { value: link, readonly: true, onclick: (ev) => ev.target.select() });
    caixaAcompanhamento.replaceChildren(el('div.pilha', { style: 'margin-bottom:10px' }, campoLink, el('div.linha',
      el('button', { onclick: async () => { await navigator.clipboard.writeText(link).catch(() => campoLink.select()); recado('Link copiado.'); } }, 'Copiar'),
      el('a.botao', { href: `https://wa.me/${e.telefone ? '55' + e.telefone.replace(/\D/g, '') : ''}?text=${encodeURIComponent(`Acompanhe sua entrega: ${link}`)}`, target: '_blank', rel: 'noopener' }, 'Enviar por WhatsApp'),
      ...botaoEmail({ link }))));
    bAcompanhamento.textContent = 'Gerar outro link';
  }) }, 'Gerar link de acompanhamento');

  abrirGaveta(e.nome, el('div',
    el('div.linha', el('span.etiqueta' + (cor ? '.' + cor : ''), texto), e.situacao === 'nao_atende' ? el('span.etiqueta.erro', 'Não atende mais') : null),
    el('p.suave.pequeno', { style: 'margin-top:8px' }, [e.documento && `Documento ${e.documento}`, e.posicao && `${e.posicao}º da lista`, e.pontos && `${e.pontos} pontos`, e.origem].filter(Boolean).join(' · ')),
    e.estado === 'entregue' ? el('p', { style: 'margin-top:10px' }, `Recebido por ${e.recebido_por} em ${horaBR(e.entregue_em)}.`, e.foto ? el('span', ' ', el('a', { href: `/arquivos/${e.foto}`, target: '_blank', rel: 'noopener' }, 'Ver foto')) : null) : null,
    e.estado === 'entregue' && e.assinatura ? el('div.assinatura-vista', el('span.suave.pequeno', 'Assinatura'), el('img', { src: `/arquivos/${e.assinatura}`, alt: `Assinatura de ${e.recebido_por}` })) : null,

    el('div.secao',
      el('h3', { style: 'margin-bottom:10px' }, 'Onde entregar'),
      el('div.local-atual', localAtual
        ? el('div', el('div.titulo', localAtual.nome, e.complemento ? el('span.suave', ` · ${e.complemento}`) : null), el('div.sub', rotuloLocal(localAtual)),
          localAtual.lat == null ? el('span.etiqueta.erro', 'Sem ponto no mapa: não entra em rota') : localAtual.ponto_aproximado ? el('span.etiqueta.alerta', 'Ponto aproximado (só a rua)') : el('span.etiqueta.ok', 'No mapa'))
        : el('div', el('div.titulo', e.desfecho === 'mudou_endereco' ? 'Mudou de endereço: falta o novo' : 'Sem endereço'), el('div.sub', 'Busque abaixo para definir onde entregar.'))),
      pendente ? el('div.pilha', { style: 'margin-top:12px' },
        outros.length || favoritos.length ? el('div.filtros',
          outros.map((x) => el('button', { title: 'Endereço que já se conhece desta pessoa', onclick: () => { const l = locais.find((y) => y.id === x.local_id); if (l) { complemento.value = x.complemento || complemento.value; escolherLocal(l); } } }, `${x.local_nome}${x.estado === 'confirmado' ? ' ✓' : ''}`)),
          favoritos.slice(0, 12).map((l) => el('button', { title: rotuloLocal(l), onclick: (ev) => usarFavorito(l, ev.currentTarget) }, `★ ${l.nome}`))) : null,
        campo(localAtual ? 'Trocar o local' : 'Buscar o local', procura), resultados, caixaEscolha,
        campo('Sala e andar', complemento),
        el('div.linha', bSalvarLocal, bProxima),
        localAtual && localAtual.lat == null ? el('p.suave.pequeno', 'Para marcar o ponto deste local sem trocar de local: busque pelo nome dele, escolha e toque no mapa.') : null)
        : el('p.suave.pequeno', { style: 'margin-top:10px' }, 'O local só muda enquanto a entrega está pendente.'),
      falhos.length ? el('p.suave.pequeno', { style: 'margin-top:10px' }, `Não está mais em: ${falhos.map((x) => x.local_nome).join(', ')}.`) : null),

    el('details.mais', el('summary', 'Mais opções'),
    aberta ? el('div.secao', el('h3', { style: 'margin-bottom:10px' }, 'Registrar resultado'),
      el('p.suave.pequeno', { style: 'margin-bottom:10px' }, 'Use quando a entrega foi feita fora de uma rota, ou para corrigir o que o entregador não registrou.'),
      campo('O que aconteceu', desfecho), campo('Recebido por', recebido), campo('Observação', obsDesfecho), bDesfecho) : null,

    el('div.secao', el('h3', { style: 'margin-bottom:10px' }, 'Detalhes'), campo('Quantidade', quantidade), campo('Observação', obs), bDetalhes),

    el('div.secao', el('h3', { style: 'margin-bottom:8px' }, 'Acompanhamento'),
      el('p.suave.pequeno', { style: 'margin-bottom:10px' }, 'Um link para quem recebe ver a situação da entrega e, com o entregador na rua, a previsão de chegada. Abre sem senha e mostra só esta entrega.'),
      caixaAcompanhamento, bAcompanhamento),

    el('div.secao', el('div.linha',
      aberta ? el('button.perigo', { onclick: (ev) => confirm('Tirar esta entrega da lista?') && salvar({ estado: 'cancelada' }, ev.currentTarget, 'Entrega cancelada.') }, 'Cancelar entrega') : null,
      !aberta ? el('button', { onclick: (ev) => salvar({ estado: 'pendente' }, ev.currentTarget, 'Entrega reaberta.') }, 'Reabrir entrega') : null,
      el('button.perigo', { onclick: (ev) => confirm(`Remover ${e.nome} da lista de vez?\n\nA entrega some da lista, da contagem e da planilha, com o histórico dela. Não dá para desfazer.`) && agir(ev.currentTarget, async () => {
        await api(`/api/entregas/${id}`, { metodo: 'DELETE' });
        fecharGaveta(); recado(`${e.nome} removido da lista.`); desenhar();
      }) }, 'Remover da lista')))),

    e.eventos.length ? el('div.secao', el('h3', { style: 'margin-bottom:8px' }, 'Histórico'),
      e.eventos.map((v) => el('p.pequeno.suave', `${horaBR(v.em)} · ${textoEvento(v)}${v.autor ? ` · ${v.autor}` : ''}`))) : null));
}
function textoEvento(v) {
  const d = v.detalhe ?? {};
  if (v.tipo === 'desfecho') return [DESFECHOS[d.desfecho], d.recebido_por && `recebido por ${d.recebido_por}`, d.observacao,
    d.distancia_m != null ? `registrado a ${distanciaTexto(d.distancia_m)} do local` : d.posicao ? 'posição do celular registrada' : null].filter(Boolean).join(', ');
  return ({ mudanca_local: 'Local alterado', confirmacao: 'Endereço confirmado', cancelamento: 'Cancelada', reabertura: 'Reaberta' })[v.tipo] ?? v.tipo;
}

// ── Locais ──────────────────────────────────────────────────────────────────
async function telaLocais() {
  const todos = await api(`/api/operacoes/${E.op}/locais`);
  const filtros = [['com', 'Com entregas'], ['favoritos', '★ Favoritos'], ['sem_ponto', 'Sem ponto no mapa'], ['todos', 'Todos']];
  if (!filtros.some(([v]) => v === E.filtroLocais)) E.filtroLocais = 'com';
  const passa = { com: (l) => l.pendentes + l.em_rota > 0 || l.partida, sem_ponto: (l) => l.lat == null && l.pendentes + l.em_rota > 0, favoritos: (l) => l.favorito, todos: () => true }[E.filtroLocais];
  const lista = todos.filter(passa);
  const alternar = el('div.alternar', [['', 'Lista'], ['mapa', 'Mapa']].map(([v, t]) => el('button', { 'aria-pressed': String((E.locaisMapa ? 'mapa' : '') === v), onclick: () => { E.locaisMapa = v === 'mapa'; telaLocais(); } }, t)));
  const cabecalho = [
    el('div.entre', el('h1', 'Locais'), el('div.linha', alternar,
      todos.some((l) => l.lat == null && l.endereco && l.pendentes > 0) ? el('button', { onclick: (ev) => agir(ev.currentTarget, async () => {
        await api(`/api/operacoes/${E.op}/pontos`, { metodo: 'POST' });
        const caixa = el('div');
        abrirGaveta('Achar os pontos no mapa', el('div.pilha', el('p.suave', 'Cada local sem ponto que tem endereço escrito é procurado no mapa, um por segundo.'), caixa));
        acompanharPontos(caixa);
      }) }, 'Achar pontos pelo endereço') : null,
      el('button', { onclick: () => gavetaLocal(null, todos) }, 'Novo local'))),
    todos.some((l) => l.partida) ? null : el('p.aviso', 'Nenhum local está marcado como ponto de partida. Abra o local de onde as rotas saem e marque a opção, para a ordem das paradas começar dali.'),
    el('div.filtros', filtros.map(([v, t]) => el('button', { 'aria-pressed': String(E.filtroLocais === v), onclick: () => { E.filtroLocais = v; telaLocais(); } }, t))),
  ];
  if (E.locaisMapa) {
    // Mapa: todos os locais do filtro de uma vez, para ver de relance quem está fora do lugar. Clicar abre o local.
    const comPonto = lista.filter((l) => l.lat != null), semPonto = lista.length - comPonto.length;
    const caixa = el('div.mapa.grande');
    tela.replaceChildren(el('div.pilha', cabecalho,
      el('div.entre', el('p.suave.pequeno', `${plural(comPonto.length, 'local', 'locais')} no mapa${semPonto ? `, ${semPonto} sem ponto (aparecem só na lista)` : ''}`),
        el('div.legenda', el('span', el('i', { style: `background:${LARANJA}` }), 'Partida'), el('span', el('i', { style: `background:${TINTA}` }), 'Ponto certo'), el('span', el('i.aproximado', { style: 'background:#b54708' }), 'Ponto aproximado'))),
      caixa));
    if (!comPonto.length) { caixa.replaceWith(el('div.lista', el('div.vazio', 'Nenhum local com ponto neste filtro.'))); return; }
    const mapa = mapaBase(caixa, [0, 0], 13);
    const itens = comPonto.map((l) => {
      const total = l.pendentes + l.em_rota;
      const m = L.marker([l.lat, l.lng], { icon: pino(l.partida ? 'S' : total || '', l.partida ? LARANJA : l.ponto_aproximado ? '#b54708' : TINTA, l.ponto_aproximado) })
        .bindTooltip(`${l.nome}${total ? ` · ${plural(total, 'entrega', 'entregas')}` : ''}${l.ponto_aproximado ? ' · ponto aproximado' : ''}`)
        .on('click', () => gavetaLocal(l, todos)).addTo(mapa);
      return { marcador: m, lat: l.lat, lng: l.lng };
    });
    // enquadra o miolo: um local distante (outra cidade) não pode encolher o mapa inteiro
    const lats = comPonto.map((l) => l.lat).sort((a, b) => a - b), lngs = comPonto.map((l) => l.lng).sort((a, b) => a - b);
    const corte = (v, f) => v[Math.min(v.length - 1, Math.max(0, Math.round(f * (v.length - 1))))];
    mapa.fitBounds(L.latLngBounds([corte(lats, 0.03), corte(lngs, 0.03)], [corte(lats, 0.97), corte(lngs, 0.97)]).pad(0.12), { animate: false });
    espalhar(mapa, itens);
    return;
  }
  tela.replaceChildren(el('div.pilha', cabecalho,
    el('p.suave.pequeno', plural(lista.length, 'local', 'locais')),
    lista.length ? el('div.lista', lista.map((l) => el('button.item', { onclick: () => gavetaLocal(l, todos) },
      el('div.corpo', el('div.titulo', l.favorito ? el('span', { style: 'color:#d97706', title: 'Favorito' }, '★ ') : null, l.nome), el('div.sub', [[l.endereco, l.cidade].filter(Boolean).join(' · ') || 'Sem endereço escrito', l.horarios?.length ? `recebe ${horariosTexto(l.horarios)}` : null].filter(Boolean).join(' · '))),
      l.partida ? el('span.etiqueta.marca', 'Partida') : null,
      l.lat == null ? el('span.etiqueta.erro', 'Sem ponto') : l.ponto_aproximado ? el('span.etiqueta.alerta', 'Ponto aproximado') : null,
      l.nota ? el('span.etiqueta', 'Tem anotação') : null,
      l.em_rota ? el('span.etiqueta.marca', `${l.em_rota} em rota`) : null,
      l.pendentes ? el('span.etiqueta' + (l.lat == null ? '' : '.ok'), plural(l.pendentes, 'entrega esperando', 'entregas esperando')) : null)))
      : el('div.lista', el('div.vazio', 'Nenhum local com esse filtro.'))));
}

function mapaBase(caixa, centro, zoom = 14) {
  const m = L.map(caixa, { attributionControl: true }).setView(centro, zoom);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m);
  setTimeout(() => m.invalidateSize(), 60);
  return m;
}
// Pino redondo com número. Ponto aproximado ganha contorno tracejado, para se ver no mapa o que é estimativa.
// `pequeno`: sem número, para mapas com muitos pinos (a visão geral das rotas).
// Cores do mapa: pinos na tinta da Sort, caminho e saída no laranja Vapt. Número escuro sobre cor clara.
const TINTA = '#0d0422', LARANJA = '#ff5c1a';
function corTexto(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? TINTA : '#fff';
}
const pino = (texto, cor = TINTA, aproximado = false, pequeno = false) => L.divIcon({ className: '', iconSize: pequeno ? [18, 18] : [28, 28], iconAnchor: pequeno ? [9, 9] : [14, 14],
  html: `<div class="pino${aproximado ? ' aproximado' : ''}${pequeno ? ' pequeno' : ''}" style="background:${cor};color:${corTexto(cor)}">${texto}</div>` });
/**
 * Enquadra o mapa. Na primeira vez usa os limites dados; depois que a pessoa mexeu no mapa, um redesenho da mesma
 * tela (chega um aviso ao vivo) volta para onde ela estava, em vez de pular de novo para o enquadramento inicial.
 */
function enquadrar(mapa, chave, limites) {
  const v = E.vistas[chave];
  if (v) mapa.setView(v.c, v.z, { animate: false });
  else mapa.fitBounds(limites, { animate: false });
  setTimeout(() => mapa.on('moveend', () => { const c = mapa.getCenter(); E.vistas[chave] = { c: [c.lat, c.lng], z: mapa.getZoom() }; }), 400);
}
// Pino do entregador: quadrado, com um anel pulsando, para não se confundir com parada.
const pinoEntregador = (cor, letra) => L.divIcon({ className: '', iconSize: [32, 32], iconAnchor: [16, 16],
  html: `<div class="pino entregador" style="background:${cor}">${letra}</div>` });
const inicial = (nome) => (nome ?? 'E').trim().charAt(0).toUpperCase() || 'E';
const CORES_ROTA = [LARANJA, '#e11d48', '#059669', '#d97706', '#0891b2', '#9333ea', '#db2777', '#475569'];

/**
 * Pinos no mesmo lugar (vários locais no mesmo prédio) ou colados um no outro ficam em leque em volta do ponto,
 * para todos os números aparecerem. Refaz a cada mudança de zoom: afastando o mapa, mais pinos se juntam.
 * itens: [{ marcador, lat, lng }]
 */
function espalhar(mapa, itens, tamanho = 28) {
  const refazer = () => {
    const pts = itens.map((i) => mapa.latLngToLayerPoint([i.lat, i.lng]));
    const feito = new Set();
    itens.forEach((item, a) => {
      if (feito.has(a)) return;
      const grupo = itens.map((_, b) => b).filter((b) => !feito.has(b) && pts[a].distanceTo(pts[b]) < tamanho * 0.85);
      grupo.forEach((b) => feito.add(b));
      if (grupo.length === 1) return item.marcador.setLatLng([item.lat, item.lng]);
      const cx = grupo.reduce((s, b) => s + pts[b].x, 0) / grupo.length, cy = grupo.reduce((s, b) => s + pts[b].y, 0) / grupo.length;
      const raio = Math.min(tamanho * 1.7, tamanho * 0.45 + tamanho * 0.18 * grupo.length);
      grupo.forEach((b, k) => { const ang = (2 * Math.PI * k) / grupo.length - Math.PI / 2; itens[b].marcador.setLatLng(mapa.layerPointToLatLng(L.point(cx + raio * Math.cos(ang), cy + raio * Math.sin(ang)))); });
    });
  };
  mapa.on('zoomend', refazer);
  refazer();
}
function centroPadrao(locais) {
  const partida = locais.find((l) => l.partida && l.lat != null);
  if (partida) return [partida.lat, partida.lng];
  const com = locais.filter((l) => l.lat != null);
  return com.length ? [com.reduce((s, l) => s + l.lat, 0) / com.length, com.reduce((s, l) => s + l.lng, 0) / com.length] : null;
}

async function gavetaLocal(l, todos) {
  const novo = !l;
  l ??= { nome: '', endereco: '', cidade: '', observacao: '', nota: '', lat: null, lng: null, partida: false, a_confirmar: 0 };
  let ponto = l.lat != null ? { lat: l.lat, lng: l.lng } : null;
  const nome = el('input', { value: l.nome }), endereco = el('input', { value: l.endereco, placeholder: 'Rua, número, bairro' }), cidade = el('input', { value: l.cidade });
  const obs = el('input', { value: l.observacao, placeholder: 'Ex.: entregar na portaria até 17h' });
  const nota = el('textarea', { rows: 3, placeholder: 'De onde veio o endereço, o que falta conferir' }, l.nota);
  const partida = el('input', { type: 'checkbox', checked: l.partida });
  const aproximado = el('input', { type: 'checkbox', checked: !!l.ponto_aproximado });
  const favorito = el('input', { type: 'checkbox', checked: !!l.favorito });
  // horário de recebimento: até dois períodos (manhã e tarde, com o almoço fechado no meio)
  const hora = (min, rotulo) => el('input', { type: 'time', value: min == null ? '' : horaMin(min), 'aria-label': rotulo, style: 'width:auto' });
  const periodos = [0, 1].map((i) => [hora(l.horarios?.[i]?.[0], `Começo do ${i + 1}º período`), hora(l.horarios?.[i]?.[1], `Fim do ${i + 1}º período`)]);
  const situacaoPonto = el('p.pequeno.suave');
  const caixa = el('div.mapa');
  const buscaTexto = el('input', { placeholder: 'Buscar endereço ou colar link do Google Maps', value: '' });
  const resultados = el('div.filtros', { style: 'margin-top:8px' });
  let mapa, marcador;
  const marcar = (p, centralizar = true, daPessoa = true) => {
    ponto = p;
    if (daPessoa) aproximado.checked = false; // quem marcou no mapa sabe onde é
    situacaoPonto.textContent = p ? `Ponto marcado: ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}. Arraste o pino ou toque no mapa para ajustar.` : 'Sem ponto. Toque no mapa, busque o endereço ou cole um link do Google Maps.';
    if (!mapa) return;
    if (marcador) marcador.remove();
    if (p) {
      // dá para arrastar o pino até a porta certa
      marcador = L.marker([p.lat, p.lng], { icon: pino('•'), draggable: true }).addTo(mapa);
      marcador.on('dragend', () => { const ll = marcador.getLatLng(); marcar({ lat: ll.lat, lng: ll.lng }, false); });
      if (centralizar) mapa.setView([p.lat, p.lng], Math.max(mapa.getZoom(), 16));
    }
  };
  const buscar = el('button', { onclick: () => agir(buscar, async () => {
    const colado = lerCoordenada(buscaTexto.value);
    if (colado) return marcar(colado);
    const consulta = buscaTexto.value.trim() || [endereco.value, cidade.value].filter(Boolean).join(', ');
    if (!consulta) throw new Error('Escreva o endereço para buscar.');
    // Busca no OpenStreetMap: só o texto do endereço sai do sistema, sem nome de destinatário.
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=4&countrycodes=br&q=${encodeURIComponent(consulta)}`).then((x) => x.json()).catch(() => []);
    if (!r.length) throw new Error('Endereço não encontrado. Marque o ponto tocando no mapa.');
    resultados.replaceChildren(...r.map((x) => el('button', { onclick: () => marcar({ lat: Number(x.lat), lng: Number(x.lon) }) }, x.display_name.split(',').slice(0, 3).join(','))));
    marcar({ lat: Number(r[0].lat), lng: Number(r[0].lon) });
  }) }, 'Buscar');
  buscaTexto.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') buscar.click(); });

  const salvar = el('button.principal', { onclick: () => agir(salvar, async () => {
    const horarios = periodos.map(([a, b]) => [minDaHora(a.value), minDaHora(b.value)]);
    if (horarios.some(([a, b]) => (a == null) !== (b == null))) throw new Error('No horário de recebimento, preencha o começo e o fim do período.');
    const corpo = { nome: nome.value, endereco: endereco.value, cidade: cidade.value, observacao: obs.value, nota: nota.value, partida: partida.checked, ponto_aproximado: aproximado.checked, favorito: favorito.checked, lat: ponto?.lat ?? null, lng: ponto?.lng ?? null,
      horarios: horarios.filter(([a]) => a != null) };
    await api(novo ? '/api/locais' : `/api/locais/${l.id}`, { metodo: novo ? 'POST' : 'PATCH', corpo });
    recado('Local salvo.'); fecharGaveta(); desenhar();
  }) }, 'Salvar local');

  let secaoPessoas = null, secaoUnir = null;
  if (!novo) {
    const pessoas = await api(`/api/operacoes/${E.op}/entregas?local=${l.id}`);
    secaoPessoas = el('div.secao', el('h3', { style: 'margin-bottom:8px' }, `Quem recebe aqui (${pessoas.length})`),
      pessoas.length ? el('div.lista', pessoas.map(itemEntrega)) : el('p.suave.pequeno', 'Ninguém nesta operação.'));
    const destino = el('select', el('option', { value: '' }, 'Escolha o local que fica'), todos.filter((x) => x.id !== l.id).sort((a, b) => a.nome.localeCompare(b.nome)).map((x) => el('option', { value: x.id }, x.nome)));
    const bUnir = el('button', { onclick: () => agir(bUnir, async () => {
      if (!destino.value) throw new Error('Escolha o local que fica.');
      if (!confirm(`Juntar "${l.nome}" em "${destino.selectedOptions[0].textContent}"? "${l.nome}" deixa de existir.`)) return;
      await api(`/api/locais/${l.id}/unir`, { metodo: 'POST', corpo: { destino_id: Number(destino.value) } });
      recado('Locais juntados.'); fecharGaveta(); desenhar();
    }) }, 'Juntar');
    secaoUnir = el('div.secao', el('h3', { style: 'margin-bottom:8px' }, 'É o mesmo lugar que outro local?'), el('div.linha', el('div.cresce', destino), bUnir));
  }

  abrirGaveta(novo ? 'Novo local' : l.nome, el('div',
    campo('Nome', nome), campo('Endereço', endereco), campo('Cidade', cidade),
    el('h3', { style: 'margin-bottom:8px' }, 'Ponto no mapa'),
    el('div.linha', { style: 'margin-bottom:8px' }, el('div.cresce', buscaTexto), buscar),
    resultados, caixa, el('div', { style: 'margin:8px 0 16px' }, situacaoPonto),
    campo('Recado para o entregador', obs),
    el('div.campo', el('label', 'Horário de recebimento (em branco: recebe a qualquer hora)'),
      el('div.linha', { style: 'gap:6px' }, periodos[0][0], el('span.suave', 'às'), periodos[0][1], el('span.suave', 'e'), periodos[1][0], el('span.suave', 'às'), periodos[1][1])),
    el('label.linha', { style: 'color:var(--tinta);font-size:15px;margin-bottom:14px' }, favorito, '★ Endereço favorito (aparece como atalho ao definir o local de qualquer entrega)'),
    salvar,
    el('details.mais', el('summary', 'Mais opções'),
      el('div.secao',
        el('label.linha', { style: 'color:var(--tinta);font-size:15px;margin-bottom:14px' }, partida, 'As rotas saem daqui (ponto de partida)'),
        el('label.linha', { style: 'color:var(--tinta);font-size:15px;margin-bottom:14px' }, aproximado, 'Ponto aproximado (o entregador navega pelo endereço escrito)'),
        campo('Anotação interna (o entregador não vê)', nota),
        el('p.suave.pequeno', 'O que mudar aqui vale ao clicar em "Salvar local".')),
      secaoUnir),
    secaoPessoas));
  const centro = ponto ? [ponto.lat, ponto.lng] : centroPadrao(todos);
  mapa = mapaBase(caixa, centro ?? [-14.2, -51.9], centro ? (ponto ? 16 : 13) : 4);
  mapa.on('click', (ev) => marcar({ lat: ev.latlng.lat, lng: ev.latlng.lng }, false));
  marcar(ponto, false, false);
}

// ── Rotas ───────────────────────────────────────────────────────────────────
const SEM_POSICAO_MS = 5 * 60_000, ATRASO_MIN = 10;
/** O que pede atenção numa rota: [texto, cor da etiqueta]. Vazio quando está tudo dentro do previsto. */
function alertasDaRota(r) {
  const a = [];
  if (r.atraso_min >= ATRASO_MIN) a.push([`Atrasada ${tempoTexto(r.atraso_min * 60)}`, 'erro']);
  if (r.fora_do_horario) a.push([plural(r.fora_do_horario, 'parada fora do horário', 'paradas fora do horário'), 'erro']);
  if (r.estado === 'liberada' && r.ao_vivo && r.posicao_em && Date.now() - new Date(r.posicao_em).getTime() > SEM_POSICAO_MS) a.push([`Sem posição ${haQuanto(r.posicao_em)}`, 'alerta']);
  if (r.estado === 'liberada' && !r.entregador_id && !r.equipe) a.push(['Na rua sem entregador definido', 'alerta']);
  return a;
}
const ESTADO_ROTA = { montando: ['Montando', ''], liberada: ['Na rua', 'marca'], concluida: ['Concluída', 'ok'] };

async function telaRotas() {
  if (E.rota) return telaRota(E.rota);
  const rotas = await api(`/api/operacoes/${E.op}/rotas`);
  const geral = rotas.length ? await api(`/api/operacoes/${E.op}/rotas/mapa`) : null;
  E.naRua = rotas.some((r) => r.estado === 'liberada');
  // cada rota com uma cor fixa (pela ordem em que foram criadas), igual no mapa e na lista
  const ids = rotas.map((r) => r.id).sort((a, b) => a - b);
  const cor = (id) => CORES_ROTA[ids.indexOf(id) % CORES_ROTA.length];
  const caixaMapa = el('div.mapa.grande');
  const abrir = (id) => { E.rota = id; telaRotas(); };
  const totais = rotas.length ? [plural(rotas.length, 'rota', 'rotas'), plural(rotas.reduce((s, r) => s + r.entregas, 0), 'entrega', 'entregas'),
    rotas.every((r) => r.metros != null) ? `${kmTexto(rotas.reduce((s, r) => s + r.metros, 0))} e ${tempoTexto(rotas.reduce((s, r) => s + r.segundos, 0))} dirigindo` : null].filter(Boolean).join(' · ') : null;
  const cartao = (r) => el('button.item', { onclick: () => abrir(r.id) },
    el('span.bolinha', { style: `background:${cor(r.id)}` }),
    el('div.corpo',
      el('div.entre', { style: 'flex-wrap:nowrap' }, el('div.titulo', `${r.nome} · ${dataBR(r.dia)}`), el('span.etiqueta' + (ESTADO_ROTA[r.estado][1] ? '.' + ESTADO_ROTA[r.estado][1] : ''), ESTADO_ROTA[r.estado][0])),
      el('div.sub', [r.entregador ?? 'Sem entregador', r.estado === 'montando' ? `sai às ${horaMin(r.saida_min)}` : null, plural(r.paradas, 'parada', 'paradas'), `${r.entregues} de ${r.entregas} entregues`].filter(Boolean).join(' · ')),
      el('div.sub', [kmTexto(r.metros), r.segundos != null ? `${tempoTexto(r.segundos)} dirigindo` : null, r.sem_sucesso ? plural(r.sem_sucesso, 'tentativa sem sucesso', 'tentativas sem sucesso') : null].filter(Boolean).join(' · ') || null),
      r.estado === 'liberada' ? el('div', { style: 'margin-top:8px' }, el('div.barra', el('i', { style: `width:${r.entregas ? (100 * (r.entregas - r.faltam)) / r.entregas : 0}%` })),
        el('div.sub', { style: 'margin-top:4px' }, [r.posicao_em ? `Posição do entregador ${haQuanto(r.posicao_em)}` : 'Entregador ainda não compartilhou a posição',
          r.ao_vivo && r.termino_min != null ? `deve terminar às ${horaMin(r.termino_min)}` : null].filter(Boolean).join(' · '))) : null,
      alertasDaRota(r).length ? el('div.linha', { style: 'gap:6px;margin-top:8px' }, alertasDaRota(r).map(([texto, c]) => el('span.etiqueta.' + c, texto))) : null));
  const temMapa = !!geral?.paradas.some((p) => p.lat != null);
  // prontas para ir para a rua: montadas e já com entregador
  const aLiberar = rotas.filter((r) => r.estado === 'montando' && (r.entregador_id || r.equipe));
  const naoSairam = rotas.filter((r) => r.estado === 'liberada' && r.entregas > 0 && r.faltam === r.entregas);
  tela.className = 'larga';
  tela.replaceChildren(el('div.dupla',
    el('div.coluna',
      el('div', el('h1', 'Rotas'), totais ? el('p.suave', { style: 'margin-top:4px' }, totais) : null),
      el('div.acoes',
        el('button.principal', { onclick: gavetaMontarRotas }, icone('mais'), 'Montar rotas'),
        aLiberar.length ? el('button', { onclick: (ev) => agir(ev.currentTarget, async () => {
          if (!confirm(`Liberar ${plural(aLiberar.length, 'rota', 'rotas')}? ${aLiberar.length === 1 ? 'Ela aparece' : 'Elas aparecem'} no aplicativo de cada entregador.`)) return;
          for (const r of aLiberar) await api(`/api/rotas/${r.id}`, { metodo: 'PATCH', corpo: { estado: 'liberada' } });
          recado(`${plural(aLiberar.length, 'rota liberada', 'rotas liberadas')}.`);
          telaRotas();
        }) }, `Liberar ${plural(aLiberar.length, 'rota', 'rotas')}`) : null,
        // liberadas sem nenhuma entrega feita: não saíram de fato; voltam todas de uma vez, sem contar atraso
        naoSairam.length ? el('button', { onclick: (ev) => agir(ev.currentTarget, async () => {
          if (!confirm(`Voltar para a separação ${naoSairam.length === 1 ? 'a rota liberada que ainda não teve entrega' : `as ${naoSairam.length} rotas liberadas que ainda não tiveram entrega`} (${naoSairam.map((r) => r.nome).join(', ')})? Saem do aplicativo do entregador e param de contar atraso.`)) return;
          for (const r of naoSairam) await api(`/api/rotas/${r.id}`, { metodo: 'PATCH', corpo: { estado: 'montando' } });
          recado(`${plural(naoSairam.length, 'rota voltou', 'rotas voltaram')} para a separação.`);
          telaRotas();
        }) }, `Voltar ${plural(naoSairam.length, 'rota', 'rotas')} para separação`) : null,
        el('button', { onclick: gavetaNovaRota }, 'Rota manual'),
        rotas.some((r) => !r.entregador_id && !r.equipe && r.estado !== 'concluida') ? el('button', { onclick: (ev) => agir(ev.currentTarget, async () => {
          const d = await api(`/api/operacoes/${E.op}/rotas/distribuir`, { metodo: 'POST' });
          recado(`${plural(d.atribuidas.length, 'rota atribuída', 'rotas atribuídas')}: ${d.atribuidas.map((a) => `${a.rota} → ${a.entregador}`).join(', ')}`.slice(0, 220));
          telaRotas();
        }) }, 'Distribuir entregadores') : null,
        el('button', { onclick: gavetaEntregadores }, 'Entregadores')),
      el('div.lista.cartoes', rotas.length ? rotas.map(cartao) : el('div.vazio', 'Nenhuma rota ainda. Uma rota reúne as entregas de alguns locais para um entregador fazer num dia.'))),
    el('div.palco', temMapa ? caixaMapa : el('div.vazio', 'O mapa aparece quando houver rota com parada marcada.'))));
  if (E.nova) { E.nova = false; gavetaMontarRotas(); }
  if (!caixaMapa.isConnected) return;
  // Mapa geral: todas as rotas juntas, uma cor por rota. Clicar num pino abre a rota dele.
  const mapa = mapaBase(caixaMapa, [0, 0], 13);
  const itens = [], todosPontos = [];
  const nomes = new Map(rotas.map((r) => [r.id, r.nome]));
  if (geral.partida) {
    const m = L.marker([geral.partida.lat, geral.partida.lng], { icon: pino('S', LARANJA), zIndexOffset: -100 }).bindTooltip(`Saída: ${geral.partida.nome}`).addTo(mapa);
    itens.push({ marcador: m, lat: geral.partida.lat, lng: geral.partida.lng });
  }
  for (const id of ids) {
    const paradas = geral.paradas.filter((p) => p.rota_id === id && p.lat != null);
    const avulsa = geral.partidas?.find((x) => x.rota_id === id);
    const saida = avulsa ?? geral.partida;
    if (avulsa) {
      const m = L.marker([avulsa.lat, avulsa.lng], { icon: pino('S', cor(id)), zIndexOffset: -100 }).bindTooltip(`${nomes.get(id)} sai de ${avulsa.nome}`).on('click', () => abrir(id)).addTo(mapa);
      itens.push({ marcador: m, lat: avulsa.lat, lng: avulsa.lng });
    }
    const caminho = [...(saida ? [[saida.lat, saida.lng]] : []), ...paradas.map((p) => [p.lat, p.lng])];
    const pelasRuas = geral.trajetos.find((t) => t.rota_id === id)?.trajeto;
    if (pelasRuas?.length) L.polyline(pelasRuas, { color: cor(id), weight: 4, opacity: .7 }).addTo(mapa);
    else L.polyline(caminho, { color: cor(id), weight: 3, opacity: .55, dashArray: '6 6' }).addTo(mapa);
    for (const p of paradas) {
      const m = L.marker([p.lat, p.lng], { icon: pino('', cor(id), p.ponto_aproximado, true) })
        .bindTooltip(`${nomes.get(id)} · ${p.ordem}. ${p.nome} · ${plural(p.entregas, 'entrega', 'entregas')}${p.ponto_aproximado ? ' · ponto aproximado' : ''}`)
        .on('click', () => abrir(id)).addTo(mapa);
      itens.push({ marcador: m, lat: p.lat, lng: p.lng });
      todosPontos.push(p);
    }
  }
  // enquadra o miolo: uma parada em outra cidade não pode encolher o mapa inteiro
  const lats = todosPontos.map((p) => p.lat).sort((a, b) => a - b), lngs = todosPontos.map((p) => p.lng).sort((a, b) => a - b);
  const corte = (v, f) => v[Math.min(v.length - 1, Math.max(0, Math.round(f * (v.length - 1))))];
  enquadrar(mapa, `rotas:${E.op}`, L.latLngBounds([corte(lats, 0.03), corte(lngs, 0.03)], [corte(lats, 0.97), corte(lngs, 0.97)]).pad(0.12));
  espalhar(mapa, itens, 18);
  // entregadores com rota em andamento; o pino anda sozinho quando chega posição nova
  const entregadores = new Map();
  const porEntregador = (ev) => {
    if (!ids.includes(ev.rota_id)) return;
    const rota = rotas.find((x) => x.id === ev.rota_id);
    const dica = `${ev.entregador ?? rota.entregador ?? 'Entregador'} · ${nomes.get(ev.rota_id)} · posição ${haQuanto(ev.em)}`;
    const m = entregadores.get(ev.rota_id);
    if (m) m.setLatLng([ev.lat, ev.lng]).setTooltipContent(dica);
    else entregadores.set(ev.rota_id, L.marker([ev.lat, ev.lng], { icon: pinoEntregador(cor(ev.rota_id), inicial(ev.entregador ?? rota.entregador)), zIndexOffset: 2000 }).bindTooltip(dica).on('click', () => abrir(ev.rota_id)).addTo(mapa));
  };
  geral.posicoes.forEach(porEntregador);
  E.aoPosicao = porEntregador;
}

/** Quem faz as entregas: cadastrar, corrigir o telefone e tirar da lista quem não trabalha mais. */
async function gavetaEntregadores() {
  const lista = await api('/api/entregadores');
  const nome = el('input', { placeholder: 'Nome', maxlength: 80 }), telefone = el('input', { placeholder: 'Telefone (opcional)', inputmode: 'tel', maxlength: 30 });
  const incluir = el('button.principal', { onclick: () => agir(incluir, async () => {
    await api('/api/entregadores', { metodo: 'POST', corpo: { nome: nome.value, telefone: telefone.value } });
    recado('Entregador cadastrado.'); gavetaEntregadores();
  }) }, 'Cadastrar');
  // Link do aplicativo: o endereço fixo do entregador, que ele instala no celular. Mostra o que já existe;
  // "Trocar link" gera outro e o anterior para de funcionar (para quando o celular foi perdido ou trocado de mãos).
  const caixaApp = el('div');
  const mostrarApp = (g, trocar = false) => agir(null, async () => {
    const { link } = await api(`/api/entregadores/${g.id}/link`, { metodo: 'POST', corpo: { trocar } });
    caixaApp.replaceChildren(el('div.cartao.pilha', { style: 'margin-bottom:18px' },
      el('div', el('h3', `Aplicativo de ${g.nome}`), el('p.suave.pequeno', { style: 'margin-top:4px' }, 'Envie este link uma vez. Ele abre no celular, sem senha, e pode ser instalado. As rotas liberadas para o entregador aparecem lá sozinhas.')),
      blocoLink(link, 'Seu aplicativo de entregas', g.telefone, g.nome),
      el('div', el('button.liso.perigo', { onclick: () => confirm(`Trocar o link de ${g.nome}? O aplicativo que ele já instalou para de funcionar.`) && mostrarApp(g, true) }, 'Trocar link'))));
    if (trocar) recado('Link trocado. O anterior não funciona mais.');
  });
  abrirGaveta('Entregadores', el('div',
    caixaApp,
    lista.length ? el('div.lista', { style: 'margin-bottom:18px' }, lista.map((g) => el('div.item',
      el('div.corpo', el('div.titulo', g.nome), el('div.sub', g.telefone || 'Sem telefone')),
      el('button', { onclick: () => mostrarApp(g) }, icone('celular'), 'Aplicativo'),
      el('button.liso.perigo', { onclick: (ev) => agir(ev.currentTarget, async () => {
        if (!confirm(`Tirar ${g.nome} da lista de entregadores? As rotas que já são dele continuam com ele.`)) return;
        await api(`/api/entregadores/${g.id}`, { metodo: 'PATCH', corpo: { ativo: false } });
        recado('Entregador tirado da lista.'); gavetaEntregadores();
      }) }, 'Tirar'))))
      : el('p.suave', { style: 'margin-bottom:18px' }, 'Nenhum entregador cadastrado ainda.'),
    el('h3', { style: 'margin-bottom:10px' }, 'Novo entregador'), campo('Nome', nome), campo('Telefone', telefone), incluir,
    el('p.suave.pequeno', { style: 'margin-top:14px' }, '"Distribuir entregadores", na tela de Rotas, reparte as rotas sem entregador entre os cadastrados, equilibrando o tempo de trabalho de cada um no dia.')));
  nome.focus();
}

const hojeLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

/**
 * O caminho normal: o sistema divide tudo o que está pronto em rotas por região, na melhor ordem, e já reparte
 * entre os entregadores cadastrados.
 */
// ── Ponto de partida avulso ─────────────────────────────────────────────────
/**
 * Escolha de onde a rota sai: a partida da conta (o de sempre), um local cadastrado ou um ponto avulso (endereço
 * buscado, link do Google Maps colado, toque no mapa ou a posição deste aparelho). `valor()` devolve null para a
 * partida da conta, { nome, lat, lng } para as outras, e lança erro se "outro ponto" ficou sem ponto.
 */
function seletorPartida(locais, padrao, inicial = null) {
  const comPonto = locais.filter((l) => l.lat != null && !l.partida).sort((a, b) => a.nome.localeCompare(b.nome));
  const escolha = el('select', { 'aria-label': 'De onde sai' },
    el('option', { value: 'padrao' }, padrao ? `${padrao.nome} (partida de sempre)` : 'Partida de sempre (nenhuma marcada)'),
    comPonto.length ? el('optgroup', { label: 'Locais cadastrados' }, comPonto.map((l) => el('option', { value: `local:${l.id}` }, l.nome))) : null,
    el('option', { value: 'outro' }, 'Outro ponto: endereço, link ou no mapa…'));
  let ponto = inicial ? { lat: inicial.lat, lng: inicial.lng } : null;
  const nome = el('input', { placeholder: 'Nome do ponto (ex.: Casa do Davi, Depósito)', value: inicial?.nome ?? '' });
  const busca = el('input', { placeholder: 'Buscar endereço ou colar link do Google Maps' });
  const resultados = el('div.filtros', { style: 'margin-top:8px' });
  const situacao = el('p.pequeno.suave');
  const caixa = el('div.mapa');
  let mapa, marcador;
  const marcar = (p, centralizar = true) => {
    ponto = p;
    situacao.textContent = p ? `Ponto: ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}. Arraste o pino ou toque no mapa para ajustar.` : 'Toque no mapa, busque o endereço, cole um link ou use a posição deste aparelho.';
    if (!mapa) return;
    marcador?.remove();
    if (p) {
      marcador = L.marker([p.lat, p.lng], { icon: pino('S', LARANJA), draggable: true }).addTo(mapa);
      marcador.on('dragend', () => { const ll = marcador.getLatLng(); marcar({ lat: ll.lat, lng: ll.lng }, false); });
      if (centralizar) mapa.setView([p.lat, p.lng], Math.max(mapa.getZoom(), 16));
    }
  };
  const buscar = el('button', { onclick: () => agir(buscar, async () => {
    const colado = lerCoordenada(busca.value);
    if (colado) return marcar(colado);
    const consulta = busca.value.trim();
    if (!consulta) throw new Error('Escreva o endereço para buscar.');
    // só o texto do endereço sai do sistema
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=4&countrycodes=br&q=${encodeURIComponent(consulta)}`).then((x) => x.json()).catch(() => []);
    if (!r.length) throw new Error('Endereço não encontrado. Toque no mapa para marcar.');
    resultados.replaceChildren(...r.map((x) => el('button', { onclick: () => { marcar({ lat: Number(x.lat), lng: Number(x.lon) }); if (!nome.value.trim()) nome.value = x.display_name.split(',').slice(0, 2).join(','); } }, x.display_name.split(',').slice(0, 3).join(','))));
    marcar({ lat: Number(r[0].lat), lng: Number(r[0].lon) });
    if (!nome.value.trim()) nome.value = r[0].display_name.split(',').slice(0, 2).join(',');
  }) }, 'Buscar');
  busca.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') buscar.click(); });
  const aqui = el('button', { onclick: () => agir(aqui, () => new Promise((ok, falha) => {
    if (!navigator.geolocation) return falha(new Error('Este aparelho não informa a posição.'));
    navigator.geolocation.getCurrentPosition((g) => { marcar({ lat: g.coords.latitude, lng: g.coords.longitude }); if (!nome.value.trim()) nome.value = 'Onde eu estava'; ok(); },
      () => falha(new Error('Não deu para pegar a posição. Libere a localização no navegador.')), { enableHighAccuracy: true, timeout: 15000 });
  })) }, icone('navegar'), 'Usar onde estou');
  const outro = el('div.pilha', { hidden: true, style: 'gap:10px;margin-top:10px' },
    nome, el('div.linha', el('div.cresce', busca), buscar, aqui), resultados, caixa, situacao);
  const mostrar = () => {
    outro.hidden = escolha.value !== 'outro';
    if (!outro.hidden && !mapa) {
      const centro = ponto ?? padrao ?? comPonto[0] ?? { lat: -7.2307, lng: -35.8817 };
      mapa = mapaBase(caixa, [centro.lat, centro.lng], ponto ? 16 : 13);
      mapa.on('click', (ev) => marcar({ lat: ev.latlng.lat, lng: ev.latlng.lng }, false));
      marcar(ponto, false);
    }
  };
  if (inicial) escolha.value = 'outro';
  escolha.addEventListener('change', mostrar);
  return {
    elemento: el('div', escolha, outro),
    iniciar: mostrar,
    valor() {
      if (escolha.value === 'padrao') return null;
      if (escolha.value.startsWith('local:')) { const l = comPonto.find((x) => `local:${x.id}` === escolha.value); return { nome: l.nome, lat: l.lat, lng: l.lng }; }
      if (!ponto) throw new Error('Marque o ponto de partida: busque, cole um link, toque no mapa ou use onde você está.');
      return { nome: nome.value.trim() || 'Ponto de partida', lat: ponto.lat, lng: ponto.lng };
    },
  };
}

/** Troca a saída de uma rota já montada. */
async function gavetaPartida(r, depois) {
  const locais = await api(`/api/operacoes/${E.op}/locais`);
  const padrao = locais.find((l) => l.partida && l.lat != null) ?? null;
  const sel = seletorPartida(locais, padrao, r.partida?.avulsa ? r.partida : null);
  const salvar = el('button.principal', { onclick: () => agir(salvar, async () => {
    await api(`/api/rotas/${r.id}`, { metodo: 'PATCH', corpo: { partida: sel.valor() } });
    fecharGaveta(); recado('Ponto de partida atualizado.'); depois();
  }) }, 'Salvar saída');
  abrirGaveta('De onde a rota sai', el('div.pilha',
    el('p.suave', 'Vale só para esta rota. Com a rota ainda sem nada entregue, as paradas são reordenadas a partir da nova saída.'),
    sel.elemento, el('div', salvar)));
  sel.iniciar();
}

async function gavetaMontarRotas() {
  const [resumo, entregadores, locais] = await Promise.all([api(`/api/operacoes/${E.op}/resumo`), api('/api/entregadores'), api(`/api/operacoes/${E.op}/locais`)]);
  const prontas = resumo.entregas.prontas;
  const saidaDe = seletorPartida(locais, locais.find((l) => l.partida && l.lat != null) ?? null);
  const dia = el('input', { type: 'date', value: hojeLocal() });
  const max = el('input', { type: 'number', min: 1, max: 500, value: 40 });
  const saida = el('input', { type: 'time', value: '08:00' });
  const repartir = el('input', { type: 'checkbox', checked: entregadores.length > 0 });
  const previsao = el('p.suave.pequeno');
  const prever = () => { const n = Math.max(1, Math.ceil(prontas / Math.max(1, Number(max.value) || 1))); previsao.textContent = `${plural(prontas, 'entrega pronta', 'entregas prontas')}: cerca de ${plural(n, 'rota', 'rotas')}.`; };
  max.addEventListener('input', prever);
  const montar = el('button.principal', { onclick: () => agir(montar, async () => {
    const r = await api(`/api/operacoes/${E.op}/rotas/automaticas`, { metodo: 'POST', corpo: { dia: dia.value, saida_min: minDaHora(saida.value) ?? 480, max_entregas: Number(max.value), partida: saidaDe.valor() } });
    let repartidas = 0;
    if (repartir.checked && entregadores.length) repartidas = (await api(`/api/operacoes/${E.op}/rotas/distribuir`, { metodo: 'POST' }).catch(() => ({ atribuidas: [] }))).atribuidas.length;
    fecharGaveta();
    recado(`${plural(r.rotas.length, 'rota montada', 'rotas montadas')}${repartidas ? `, repartidas entre ${plural(entregadores.length, 'entregador', 'entregadores')}` : ''}.${r.entregas_fora ? ` ${plural(r.entregas_fora, 'entrega ficou', 'entregas ficaram')} de fora por estar em local sem ponto no mapa.` : ''}`);
    irPara('rotas');
  }) }, 'Montar rotas');
  abrirGaveta('Montar rotas', el('div',
    el('p.suave', { style: 'margin-bottom:14px' }, 'O sistema divide a cidade em regiões, monta uma rota por região e deixa as paradas na melhor ordem. Depois dá para mover parada de uma rota para outra.'),
    el('div.linha', el('div.cresce', campo('Dia', dia)), el('div.cresce', campo('Saída às', saida))),
    el('div.campo', el('label', 'Saindo de'), saidaDe.elemento),
    campo('Entregas por rota, no máximo (quanto cabe em cada carro)', max),
    entregadores.length ? el('label.linha', { style: 'margin:0 0 14px;font-size:15px;color:var(--tinta);flex-wrap:nowrap;align-items:flex-start' }, repartir, el('span', `Repartir as rotas entre ${entregadores.length === 1 ? entregadores[0].nome : `os ${entregadores.length} entregadores`}`))
      : el('p.aviso', { style: 'margin-bottom:14px' }, 'Nenhum entregador cadastrado. As rotas saem sem dono; cadastre em "Entregadores" e escolha depois.'),
    el('div', { style: 'margin-bottom:14px' }, previsao),
    prontas ? montar : el('p.aviso', 'Nenhuma entrega pronta. Uma entrega fica pronta quando tem local e o local tem ponto no mapa.'),
    resumo.locais.sem_ponto ? el('p.suave.pequeno', { style: 'margin-top:14px' }, `${plural(resumo.locais.sem_ponto, 'local sem ponto no mapa fica', 'locais sem ponto no mapa ficam')} de fora.`) : null));
  prever();
}

async function gavetaNovaRota() {
  const [locais, entregadores] = await Promise.all([api(`/api/operacoes/${E.op}/locais`), api('/api/entregadores')]);
  const dia = el('input', { type: 'date', value: hojeLocal() });
  const saida = el('input', { type: 'time', value: '08:00' });
  const entregador = el('select', el('option', { value: '' }, 'Definir depois'), el('option', { value: 'equipe' }, 'Toda a equipe'), entregadores.map((g) => el('option', { value: g.id }, g.nome)), el('option', { value: 'novo' }, '+ Cadastrar entregador'));
  entregador.addEventListener('change', () => agir(null, async () => {
    if (entregador.value !== 'novo') return;
    const n = prompt('Nome do entregador');
    entregador.value = '';
    if (!n?.trim()) return;
    const g = await api('/api/entregadores', { metodo: 'POST', corpo: { nome: n } });
    entregador.insertBefore(el('option', { value: g.id }, g.nome), entregador.lastChild);
    entregador.value = g.id;
  }));
  const caixaLocais = el('div.lista'), total = el('p.suave.pequeno');
  const marcados = new Set();
  const comEntrega = locais.filter((l) => l.pendentes > 0);
  function desenharLocais() {
    caixaLocais.replaceChildren(...(comEntrega.length ? comEntrega.map((l) => {
      const c = el('input', { type: 'checkbox', checked: marcados.has(l.id), onchange: () => { c.checked ? marcados.add(l.id) : marcados.delete(l.id); somar(); } });
      return el('label.item', { style: 'margin:0;cursor:pointer' }, c,
        el('div.corpo', el('div.titulo', l.nome), l.lat == null ? el('div.sub', 'Sem ponto no mapa: vai para o fim da rota') : null),
        el('span.suave.num', plural(l.pendentes, 'entrega', 'entregas')));
    }) : [el('div.vazio', 'Não há entrega esperando em nenhum local.')]));
    somar();
  }
  function somar() {
    const escolhidos = comEntrega.filter((l) => marcados.has(l.id));
    total.textContent = `${plural(escolhidos.length, 'parada', 'paradas')}, ${plural(escolhidos.reduce((s, l) => s + l.pendentes, 0), 'entrega', 'entregas')}`;
  }
  const todosB = el('button.liso', { onclick: () => { const tudo = comEntrega.every((l) => marcados.has(l.id)); comEntrega.forEach((l) => (tudo ? marcados.delete(l.id) : marcados.add(l.id))); desenharLocais(); } }, 'Marcar todos');
  const montar = el('button.principal', { onclick: () => agir(montar, async () => {
    const r = await api(`/api/operacoes/${E.op}/rotas`, { metodo: 'POST', corpo: { dia: dia.value, saida_min: minDaHora(saida.value) ?? 480, entregador_id: entregador.value === 'equipe' ? 'equipe' : Number(entregador.value) || null, local_ids: [...marcados] } });
    fecharGaveta();
    recado(`Rota montada: ${plural(r.paradas, 'parada', 'paradas')}, ${plural(r.entregas, 'entrega', 'entregas')}.`);
    irPara('rotas', { rota: r.id });
  }) }, 'Montar rota');
  abrirGaveta('Rota manual', el('div',
    el('p.suave', { style: 'margin-bottom:14px' }, 'Para escolher à mão os locais de uma rota. As paradas saem na melhor ordem.'),
    el('div.linha', el('div.cresce', campo('Dia', dia)), el('div.cresce', campo('Saída às', saida))),
    campo('Entregador', entregador),
    el('div.entre', { style: 'margin-bottom:8px' }, el('h3', 'Locais'), todosB),
    caixaLocais, el('div', { style: 'margin:10px 0 14px' }, total), montar));
  desenharLocais();
}

/**
 * "Enviar por e-mail": abre um campo para o endereço e manda pelo servidor (o texto do e-mail é montado lá, com o
 * botão "Acesse aqui o sistema" e as marcas do Vapt e da Sort). `corpo` = o que vai para /api/email além do "para".
 */
function botaoEmail(corpo) {
  const caixa = el('div.linha', { hidden: true, style: 'width:100%' });
  const para = el('input', { type: 'email', placeholder: 'email@exemplo.com', autocomplete: 'email', style: 'flex:1;min-width:200px' });
  const enviar = el('button.principal', { onclick: () => agir(enviar, async () => {
    if (!para.value.trim()) throw new Error('Escreva o e-mail.');
    await api('/api/email', { metodo: 'POST', corpo: { ...corpo, para: para.value.trim() } });
    recado(`E-mail enviado para ${para.value.trim()}.`);
    caixa.hidden = true; para.value = '';
  }) }, 'Enviar');
  para.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') enviar.click(); });
  caixa.append(para, enviar);
  const abrir = el('button', { onclick: () => { caixa.hidden = !caixa.hidden; if (!caixa.hidden) para.focus(); } }, 'Enviar por e-mail');
  return [abrir, caixa];
}

/** Um endereço para copiar ou mandar pelo WhatsApp. */
function blocoLink(link, texto, telefone = '', nome = '') {
  const campoLink = el('input', { value: link, readonly: true, onclick: (ev) => ev.target.select() });
  const fone = telefone ? '55' + telefone.replace(/\D/g, '').replace(/^55/, '') : '';
  return el('div.pilha', campoLink, el('div.linha',
    el('button', { onclick: async () => { await navigator.clipboard.writeText(link).catch(() => campoLink.select()); recado('Link copiado.'); } }, 'Copiar'),
    el('a.botao', { href: `https://wa.me/${fone}?text=${encodeURIComponent(`${texto}: ${link}`)}`, target: '_blank', rel: 'noopener' }, 'Enviar por WhatsApp'),
    ...botaoEmail({ link, nome })));
}

/**
 * Como o entregador recebe a rota. Com entregador definido, o caminho é o aplicativo dele (endereço fixo, que
 * mostra todas as rotas liberadas para ele). O link avulso mostra só esta rota e serve para quem não usa o aplicativo.
 */
async function gavetaLinkEntregador(r) {
  if (r.equipe) return gavetaLinkEquipe(r);
  const entregadores = r.entregador_id ? await api('/api/entregadores') : [];
  const g = entregadores.find((x) => x.id === r.entregador_id);
  const app = g ? (await api(`/api/entregadores/${g.id}/link`, { metodo: 'POST', corpo: {} })).link : null;
  const caixaAvulso = el('div');
  const bAvulso = el('button', { onclick: () => agir(bAvulso, async () => {
    const { link } = await api(`/api/rotas/${r.id}/link`, { metodo: 'POST' });
    caixaAvulso.replaceChildren(blocoLink(link, `Rota ${r.nome} (${dataBR(r.dia)})`, g?.telefone, `${r.nome} (${dataBR(r.dia)})`));
    bAvulso.textContent = 'Gerar outro link desta rota';
  }) }, 'Gerar link só desta rota');
  abrirGaveta('Link do entregador', el('div',
    app ? el('div.pilha',
      el('div', el('h3', `Aplicativo de ${g.nome}`), el('p.suave.pequeno', { style: 'margin-top:4px' }, 'É o endereço fixo dele: abre no celular sem senha, pode ser instalado e mostra as rotas liberadas para ele. Esta rota já está lá. Envie uma vez só.')),
      blocoLink(app, 'Seu aplicativo de entregas', g.telefone, g.nome))
      : el('p.aviso', 'Esta rota está sem entregador. Escolha o entregador na tela da rota para usar o aplicativo dele, ou gere abaixo um link só desta rota.'),
    el('div.secao', el('h3', 'Link só desta rota'),
      el('p.suave.pequeno', { style: 'margin:4px 0 12px' }, 'Para quem não usa o aplicativo. Abre sem senha e mostra apenas esta rota. Gerar outro invalida o anterior.'),
      el('div.pilha', caixaAvulso, el('div', bAvulso)))));
}

/** Rota da equipe: ela já aparece no aplicativo de cada entregador; a gaveta traz o link fixo de cada um. */
async function gavetaLinkEquipe(r) {
  const entregadores = await api('/api/entregadores');
  const blocos = [];
  for (const g of entregadores) {
    const { link } = await api(`/api/entregadores/${g.id}/link`, { metodo: 'POST', corpo: {} });
    blocos.push(el('div.secao', el('h3', g.nome), blocoLink(link, 'Seu aplicativo de entregas', g.telefone, g.nome)));
  }
  abrirGaveta('Rota da equipe', el('div',
    el('p.suave.pequeno', 'Esta rota aparece no aplicativo de todos os entregadores. Cada entrega fica registrada com o nome de quem registrou, e é assim que o desempenho conta. Quem já tem o aplicativo não precisa de link novo.'),
    entregadores.length ? blocos : el('p.aviso', 'Nenhum entregador cadastrado.')));
}

async function telaRota(id) {
  const [r, rotas, entregadores] = await Promise.all([api(`/api/rotas/${id}`), api(`/api/operacoes/${E.op}/rotas`), api('/api/entregadores')]);
  const [txt, cor] = ESTADO_ROTA[r.estado];
  const entregas = r.paradas.flatMap((p) => p.entregas);
  const feitas = entregas.filter((e) => e.estado === 'entregue').length;
  const aplicar = (corpo, botao, msg) => agir(botao, async () => { await api(`/api/rotas/${id}`, { metodo: 'PATCH', corpo }); if (msg) recado(msg); telaRota(id); });
  const mover = (i, d) => { const ordem = r.paradas.map((p) => p.local_id); [ordem[i], ordem[i + d]] = [ordem[i + d], ordem[i]]; aplicar({ ordem }); };
  // Liberar a rota e entregar o link ao entregador. Tudo numa gaveta: a tela de trás é redesenhada a cada aviso ao
  // vivo (inclusive o da própria liberação), e o link não pode sumir junto.
  const bLink = el('button.principal', { onclick: () => agir(bLink, async () => {
    if (r.estado === 'montando') { await api(`/api/rotas/${id}`, { metodo: 'PATCH', corpo: { estado: 'liberada' } }); recado('Rota liberada.'); }
    await gavetaLinkEntregador(r);
    telaRota(id);
  }) }, r.estado === 'montando' ? 'Liberar rota' : 'Link do entregador');
  const caixaMapa = el('div.mapa.alto');
  const marcadores = []; // pino de cada parada, na ordem: passar o mouse na parada destaca o pino
  const semPonto = r.paradas.filter((p) => p.lat == null).length;

  // quem faz a rota: troca aqui mesmo, sem refazer a rota
  const entregador = el('select', { 'aria-label': 'Entregador', style: 'width:auto;min-width:190px' },
    el('option', { value: '' }, 'Sem entregador'), el('option', { value: 'equipe', selected: !!r.equipe }, 'Toda a equipe'),
    entregadores.map((g) => el('option', { value: g.id, selected: !r.equipe && g.id === r.entregador_id }, g.nome)), el('option', { value: 'novo' }, '+ Cadastrar entregador'));
  entregador.addEventListener('change', () => agir(entregador, async () => {
    let valor = entregador.value;
    if (valor === 'novo') {
      const n = prompt('Nome do entregador');
      if (!n?.trim()) { entregador.value = r.equipe ? 'equipe' : r.entregador_id ?? ''; return; }
      valor = (await api('/api/entregadores', { metodo: 'POST', corpo: { nome: n } })).id;
    }
    await api(`/api/rotas/${id}`, { metodo: 'PATCH', corpo: { entregador_id: valor === 'equipe' ? 'equipe' : Number(valor) || null } });
    recado(valor === 'equipe' ? 'A rota aparece no aplicativo de todos os entregadores.' : 'Entregador da rota atualizado.');
    telaRota(id);
  }));

  // mover uma parada para outra rota, ou tirar da rota
  const outras = rotas.filter((x) => x.id !== id).sort((a, b) => a.id - b.id);
  const seletorMover = (p) => {
    if (!p.entregas.some((e) => e.estado === 'em_rota')) return null;
    const s = el('select', { 'aria-label': `Mover ${p.nome}`, style: 'width:auto;min-height:32px;padding:4px 8px;font-size:13px' },
      el('option', { value: '' }, 'Mover…'), outras.map((x) => el('option', { value: x.id }, `Para ${x.nome}`)), el('option', { value: 'fila' }, 'Tirar da rota'));
    s.addEventListener('change', () => agir(s, async () => {
      const destino = s.value;
      s.value = '';
      if (!destino) return;
      if (destino === 'fila' && !confirm(`Tirar "${p.nome}" desta rota? As entregas voltam para a fila.`)) return;
      const resp = await api(`/api/rotas/${id}/paradas/${p.local_id}/mover`, { metodo: 'POST', corpo: destino === 'fila' ? {} : { rota_id: Number(destino) } });
      recado(destino === 'fila' ? 'Parada tirada da rota.' : 'Parada movida.');
      if (resp.rota_removida) { E.rota = null; telaRotas(); } else telaRota(id);
    }));
    return s;
  };

  // hora de saída: muda aqui; a previsão de cada parada acompanha (com a rota na rua, vale a hora de agora)
  const saida = el('input', { type: 'time', value: horaMin(r.saida_min), 'aria-label': 'Hora de saída', style: 'width:auto' });
  saida.addEventListener('change', () => { const m = minDaHora(saida.value); if (m != null) aplicar({ saida_min: m }, saida, 'Hora de saída atualizada.'); });
  const dia = el('input', { type: 'date', value: String(r.dia).slice(0, 10), 'aria-label': 'Dia da rota', style: 'width:auto' });
  dia.addEventListener('change', () => { if (dia.value) aplicar({ dia: dia.value }, dia, 'Dia da rota atualizado.'); });
  const fora = r.paradas.filter((p) => p.fora_do_horario).length;
  // Parada longe das outras (em outra cidade, por exemplo): a mais de 10 km da saída e bem além do grosso da rota.
  // A divisão automática não separa sozinha; quem decide se ela fica, muda de rota ou sai é quem monta.
  const kmDaSaida = r.paradas.map((p) => (r.partida && p.lat != null ? distanciaKm(r.partida, p) : null));
  const emOrdem = kmDaSaida.filter((k) => k != null).sort((a, b) => a - b), meio = emOrdem[Math.floor(emOrdem.length / 2)] ?? 0;
  const longe = (i) => kmDaSaida[i] != null && kmDaSaida[i] > 10 && kmDaSaida[i] > 2.5 * meio;
  const longes = r.paradas.filter((p, i) => longe(i) && p.entregas.some((e) => e.estado === 'em_rota'));
  const google = linksGoogle(r.paradas.filter((p) => p.lat != null || p.endereco), r.partida);
  tela.className = 'larga';
  tela.replaceChildren(el('div.dupla', el('div.coluna',
    el('div', el('button.liso', { onclick: () => { E.rota = null; telaRotas(); } }, '← Rotas')),
    el('div.entre', el('div', el('div.linha', { style: 'gap:6px' }, el('h1', r.nome), el('button.liso', { title: 'Dar outro nome à rota', onclick: () => {
        const novo = prompt('Nome da rota', r.nome);
        if (novo?.trim() && novo.trim() !== r.nome) aplicar({ nome: novo.trim() }, null, 'Rota renomeada.');
      } }, 'Renomear')),
      el('p.suave', [dataBR(r.dia), plural(r.paradas.length, 'parada', 'paradas'), `${feitas} de ${entregas.length} entregues`,
        r.km ? `${r.trajeto_fonte === 'ruas' ? '' : 'cerca de '}${String(r.km).replace('.', ',')} km` : null,
        r.minutos ? `${tempoTexto(r.minutos * 60)} dirigindo` : null].filter(Boolean).join(' · ')),
      r.previsao_total_s ? el('p.suave.pequeno', r.ao_vivo ? `Previsão de término: ${horaMin(r.termino_min)}, contando o tempo em cada parada.`
        : `Previsão: sai às ${horaMin(r.saida_min)} e termina às ${horaMin(r.termino_min)} (${tempoTexto(r.previsao_total_s)}), contando o tempo em cada parada.`) : null,
      r.atraso_min >= ATRASO_MIN ? el('p.pequeno', { style: 'color:var(--erro);font-weight:600' }, `Atrasada ${tempoTexto(r.atraso_min * 60)} em relação ao plano (saída às ${horaMin(r.saida_min)}).`) : null,
      r.estado === 'liberada' ? el('p.suave.pequeno', { id: 'posicao-texto' }, r.posicao ? `Entregador no mapa, posição ${haQuanto(r.posicao.em)}.` : 'O entregador ainda não compartilhou a posição.') : null),
      el('span.etiqueta' + (cor ? '.' + cor : ''), txt)),
    el('div.acoes', entregador,
      r.estado === 'concluida' ? null : el('label.linha', { style: 'margin:0;gap:6px;font-size:15px' }, 'Dia', dia),
      r.ao_vivo || r.estado === 'concluida' ? null : el('label.linha', { style: 'margin:0;gap:6px;font-size:15px' }, 'Saída às', saida)),
    el('div.acoes', bLink, el('a.botao', { href: `/rotas/${id}/imprimir`, target: '_blank', rel: 'noopener' }, 'Imprimir folha'),
      el('button', { onclick: (ev) => aplicar({ otimizar: true }, ev.currentTarget, 'Paradas reordenadas pelo menor caminho.') }, 'Menor caminho')),
    // o que tira a rota da rua fica recolhido: não fica lado a lado com o uso de todo dia, onde um toque errado custa caro
    el('details.mais-acoes', el('summary', 'Mais ações'), el('div.acoes',
      // não deu tempo de sair (ou o entregador voltou): a rota sai do aplicativo dele e para de contar atraso
      r.estado === 'liberada' ? el('button', { onclick: (ev) => {
        if (!confirm('Voltar a rota para a separação? Ela sai do aplicativo do entregador e para de contar atraso. O que já foi entregue continua registrado; o resto fica na rota, para liberar de novo depois.')) return;
        aplicar({ estado: 'montando' }, ev.currentTarget, 'Rota de volta para a separação.');
      } }, 'Voltar para separação') : null,
      el('button.perigo', { onclick: (ev) => agir(ev.currentTarget, async () => {
        if (!confirm('Desfazer a rota? O que ainda não foi entregue volta para a fila.')) return;
        await api(`/api/rotas/${id}`, { metodo: 'DELETE' }); recado('Rota desfeita.'); E.rota = null; telaRotas();
      }) }, 'Desfazer rota'))),
    r.trajeto_fonte === 'ruas' ? null : el('p.aviso', 'O serviço de trajeto por ruas não respondeu: a linha está reta e a distância é uma estimativa. "Menor caminho" tenta de novo.'),
    semPonto ? el('p.aviso', `${plural(semPonto, 'parada está', 'paradas estão')} sem ponto no mapa e ${semPonto === 1 ? 'ficou' : 'ficaram'} no fim da rota. Marque o ponto em Locais e use "Menor caminho".`) : null,
    el('div.entre', { style: 'border:1px solid var(--linha);border-radius:var(--raio);padding:10px 14px' },
      el('div', { style: 'min-width:0' }, el('div.rotulo', 'Sai de'), el('div', { style: 'font-weight:600' }, r.partida ? r.partida.nome : 'Primeira parada (sem partida marcada)'),
        r.partida?.avulsa ? el('div.suave.pequeno', 'Ponto só desta rota') : null),
      r.estado === 'concluida' ? null : el('button', { onclick: () => gavetaPartida(r, () => telaRota(id)) }, 'Trocar')),
    longes.length ? el('p.aviso', `${longes.length === 1 ? 'Uma parada fica' : `${longes.length} paradas ficam`} longe das outras: ${longes.map((p) => `${p.nome} (${Math.round(kmDaSaida[r.paradas.indexOf(p)])} km da saída)`).join(', ')}. Se não compensa ir no mesmo dia, use "Mover…" na parada para passar a outra rota ou tirar desta.`) : null,
    fora ? el('p.aviso.erro', `Pela previsão, ${plural(fora, 'parada é alcançada', 'paradas são alcançadas')} com o local já fechado. "Menor caminho" refaz a ordem pelo horário; se não resolver, antecipe a saída ou passe a parada para outra rota.`) : null,
    google.length ? el('p.suave.pequeno', 'Conferir no Google Maps: ', google.flatMap((g, i) => [i ? ', ' : '', el('a', { href: g.url, target: '_blank', rel: 'noopener' }, google.length === 1 ? 'rota inteira' : `paradas ${g.de} a ${g.ate}`)])) : null,
    el('div.trilho', r.paradas.map((p, i) => el('div.parada' + (p.entregas.length && p.entregas.every((e) => e.estado !== 'em_rota') ? '.feita' : ''), { id: `parada-${i}`,
      onmouseenter: () => marcadores[i]?.getElement()?.classList.add('destaque'), onmouseleave: () => marcadores[i]?.getElement()?.classList.remove('destaque') },
      el('header', el('span.ordem', i + 1),
        el('div', { style: 'flex:1;min-width:0' }, el('h3', p.nome), el('p.suave.pequeno', [p.endereco, p.cidade, p.observacao].filter(Boolean).join(' · ')),
          el('div.linha', { style: 'gap:6px;margin-top:2px' },
            p.chegada_min != null ? el('span.etiqueta.marca', `Chegada prevista ${horaMin(p.chegada_min)}`) : null,
            p.horarios?.length ? el('span.etiqueta', `Recebe ${horariosTexto(p.horarios)}`) : null,
            longe(i) ? el('span.etiqueta.alerta', `A ${Math.round(kmDaSaida[i])} km da saída`) : null,
            p.adiada ? el('span.etiqueta.alerta', 'Deixada para depois pelo entregador') : null,
            p.fora_do_horario ? el('span.etiqueta.erro', 'Chega com o local fechado') : null,
            p.espera_s >= 120 ? el('span.etiqueta.alerta', `Espera ${tempoTexto(p.espera_s)} até abrir`) : null,
            p.lat == null ? el('span.etiqueta.erro', 'Sem ponto') : p.ponto_aproximado ? el('span.etiqueta.alerta', 'Ponto aproximado') : null)),
        el('div.linha', { style: 'gap:4px' }, seletorMover(p),
          el('button.liso', { disabled: i === 0, onclick: () => mover(i, -1), 'aria-label': 'Subir parada' }, '↑'),
          el('button.liso', { disabled: i === r.paradas.length - 1, onclick: () => mover(i, 1), 'aria-label': 'Descer parada' }, '↓'))),
      p.entregas.map((e) => el('div.entrega', el('div.corpo', el('div', e.nome), el('div.suave.pequeno', [e.complemento, e.quantidade > 1 ? `${e.quantidade} volumes` : null, e.recebido_por && `recebido por ${e.recebido_por}`].filter(Boolean).join(' · '))),
        el('span.etiqueta' + (e.estado === 'entregue' ? '.ok' : e.estado === 'falhou' ? '.erro' : ''), e.estado === 'entregue' ? 'Entregue' : e.estado === 'falhou' ? DESFECHOS[e.desfecho] : 'A entregar'))),
      p.tentativas.map((t) => el('div.entrega', el('div.corpo', el('div.suave', t.nome), t.observacao ? el('div.suave.pequeno', t.observacao) : null), el('span.etiqueta.alerta', DESFECHOS[t.desfecho]))))))),
    el('div.palco', caixaMapa,
      el('div.sobre.legenda', el('span', el('i', { style: `background:${LARANJA}` }), 'Saída'), el('span', el('i', { style: `background:${TINTA}` }), 'A entregar'), el('span', el('i', { style: 'background:#067647' }), 'Concluída'),
        r.paradas.some((p) => p.ponto_aproximado) ? el('span', el('i.aproximado', { style: `background:${TINTA}` }), 'Ponto aproximado') : null))));

  const pontos = r.paradas.filter((p) => p.lat != null);
  if (!pontos.length && !r.partida) { caixaMapa.parentNode.replaceChildren(el('div.vazio', 'Nenhuma parada desta rota tem ponto no mapa.')); return; }
  const mapa = mapaBase(caixaMapa, [0, 0], 13);
  const caminho = [], itens = [];
  if (r.partida) {
    caminho.push([r.partida.lat, r.partida.lng]);
    const m = L.marker(caminho[0], { icon: pino('S', LARANJA), zIndexOffset: -100 }).bindTooltip(`Saída: ${r.partida.nome}`).addTo(mapa);
    itens.push({ marcador: m, lat: r.partida.lat, lng: r.partida.lng });
  }
  r.paradas.forEach((p, i) => {
    if (p.lat == null) return;
    caminho.push([p.lat, p.lng]);
    const feita = p.entregas.every((e) => e.estado !== 'em_rota');
    const m = L.marker([p.lat, p.lng], { icon: pino(i + 1, feita ? '#067647' : TINTA, p.ponto_aproximado) })
      .bindTooltip(`${i + 1}. ${p.nome} · ${plural(p.entregas.length, 'entrega', 'entregas')}${p.ponto_aproximado ? ' · ponto aproximado' : ''}`)
      .on('click', () => { const cartao = document.getElementById(`parada-${i}`); cartao.scrollIntoView({ behavior: 'smooth', block: 'center' }); cartao.classList.add('destaque'); setTimeout(() => cartao.classList.remove('destaque'), 1800); })
      .addTo(mapa);
    marcadores[i] = m;
    itens.push({ marcador: m, lat: p.lat, lng: p.lng });
  });
  // com trajeto por ruas, a linha segue as ruas; sem ele, liga os pontos em reta tracejada
  if (r.trajeto?.length) L.polyline(r.trajeto, { color: LARANJA, weight: 5, opacity: .85 }).addTo(mapa);
  else L.polyline(caminho, { color: LARANJA, weight: 3, opacity: .7, dashArray: '6 6' }).addTo(mapa);
  enquadrar(mapa, `rota:${id}`, L.latLngBounds([...caminho, ...(r.trajeto ?? [])]).pad(0.12));
  espalhar(mapa, itens);
  // entregador no mapa: aparece quando ele compartilha a posição e anda sozinho a cada posição nova
  let entregadorNoMapa = null;
  const mostrarEntregador = (pos) => {
    if (pos.rota_id != null && pos.rota_id !== id) return;
    const dica = `${r.entregador ?? 'Entregador'} · posição ${haQuanto(pos.em)}`;
    if (entregadorNoMapa) entregadorNoMapa.setLatLng([pos.lat, pos.lng]).setTooltipContent(dica);
    else entregadorNoMapa = L.marker([pos.lat, pos.lng], { icon: pinoEntregador(TINTA, inicial(r.entregador)), zIndexOffset: 2000 }).bindTooltip(dica).addTo(mapa);
    const texto = document.getElementById('posicao-texto');
    if (texto) texto.textContent = `Entregador no mapa, posição ${haQuanto(pos.em)}.`;
  };
  if (r.posicao) mostrarEntregador(r.posicao);
  E.aoPosicao = r.estado === 'liberada' ? mostrarEntregador : null;
}

// ── Resultados ──────────────────────────────────────────────────────────────
async function telaResultados() {
  const r = await api(`/api/operacoes/${E.op}/desempenho`);
  const n = r.entregas, tentadas = n.entregues + n.encerradas_sem_entrega + n.aguardando_nova_tentativa;
  if (!tentadas) {
    return tela.replaceChildren(el('div.pilha', el('h1', 'Resultados'), el('div.lista', el('div.vazio', 'Os resultados aparecem quando as primeiras entregas forem registradas.'))));
  }
  const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '—');
  tela.replaceChildren(el('div.pilha',
    el('div.entre', el('h1', 'Resultados'), botaoPlanilha()),
    el('div.grade',
      el('div.cartao', el('div.numero.num', pct(n.entregues, n.total)), el('div.suave', `entregue (${n.entregues} de ${n.total})`)),
      el('div.cartao', el('div.numero.num', pct(n.de_primeira, tentadas)), el('div.suave', `de primeira (${n.de_primeira} de ${tentadas} tentadas)`)),
      el('div.cartao', el('div.numero.num', n.aguardando_nova_tentativa), el('div.suave', 'aguardando nova tentativa')),
      el('div.cartao', el('div.numero.num', n.encerradas_sem_entrega), el('div.suave', 'encerradas sem entrega'))),
    r.motivos.length ? el('div.pilha', el('h2', { style: 'margin-top:8px' }, 'Por que não entregou'),
      el('div.lista', r.motivos.map((m) => el('div.item', el('div.corpo', el('div.titulo', DESFECHOS[m.desfecho] ?? m.desfecho)), el('span.num', plural(m.vezes, 'vez', 'vezes')))))) : null,
    r.rotas.length ? el('div.pilha', el('h2', { style: 'margin-top:8px' }, 'Previsto e real por rota'),
      el('div.lista', r.rotas.map((x) => el('div.item',
        el('div.corpo', el('div.titulo', `${x.nome} · ${dataBR(x.dia)}`),
          el('div.sub', [x.entregador ?? 'Sem entregador', `${x.entregues} de ${x.registros} registros entregues`, x.estado === 'concluida' ? null : 'em andamento'].filter(Boolean).join(' · '))),
        el('div', { style: 'text-align:right' }, el('div.num', x.real_s > 0 ? tempoTexto(x.real_s) : '—'), el('div.sub', x.previsto_s ? `previsto ${tempoTexto(x.previsto_s)}` : 'sem previsão'))))),
      el('p.suave.pequeno', 'O tempo real vai do começo da rota (primeira posição ou primeiro registro) ao último registro. A previsão soma a direção com o tempo estimado em cada parada.')) : null,
    r.entregadores.length ? el('div.pilha', el('h2', { style: 'margin-top:8px' }, 'Por entregador'),
      el('div.lista', r.entregadores.map((g) => el('div.item', el('div.corpo', el('div.titulo', g.nome)), el('span.num.suave', `${g.entregues} de ${g.registros} entregues`))))) : null));
}

// ── ao vivo ─────────────────────────────────────────────────────────────────
// O servidor avisa quando uma entrega é registrada, o entregador anda ou uma rota muda. Posição só move o pino;
// o resto redesenha a tela aberta (Início ou Rotas), sem mexer em quem está com uma gaveta aberta.
let espera;
function ligarAoVivo() {
  const fonte = new EventSource('/api/ao-vivo');
  fonte.onopen = () => document.body.classList.add('ao-vivo');
  fonte.onerror = () => document.body.classList.remove('ao-vivo'); // o navegador tenta de novo sozinho
  fonte.onmessage = (m) => {
    const ev = JSON.parse(m.data);
    if (ev.tipo === 'posicao') return E.aoPosicao?.(ev);
    if (ev.tipo === 'adiada') return recado(`${ev.autor}: deixou ${ev.nome} para depois`);
    if (ev.tipo === 'desfecho' && ev.autor !== 'painel') recado(`${ev.autor}: ${DESFECHOS[ev.desfecho] ?? ev.desfecho}${ev.nome ? ` · ${ev.nome}` : ''}`);
    if (gavetaRaiz.children.length || !['inicio', 'rotas', 'resultados'].includes(E.aba)) return;
    clearTimeout(espera);
    espera = setTimeout(desenhar, 500);
  };
}

setInterval(() => {
    if (!E.naRua || document.hidden || gavetaRaiz.children.length) return;
    if (E.aba === 'inicio' || (E.aba === 'rotas' && !E.rota)) desenhar();
  }, 60_000);

// ── Contas (só a conta de desenvolvedor vê) ─────────────────────────────────
// Cria a conta de outra pessoa ou empresa e gera senha nova para quem esqueceu. A senha aparece uma vez só.
function caixaSenha(r, titulo) {
  const texto = `Vapt: ${location.origin}/entrar
Conta: ${r.slug}
Senha: ${r.senha}`;
  return el('div.cartao.pilha', { style: 'margin-bottom:14px;border-color:var(--marca)' },
    el('h3', titulo),
    el('p', 'Conta: ', el('b', r.slug), el('br'), 'Senha: ', el('b', { style: 'font-family:ui-monospace,monospace;font-size:17px' }, r.senha)),
    el('p.suave.pequeno', 'Senha provisória: vale para o primeiro acesso, quando a pessoa escolhe a dela. Anote ou envie agora: ela não aparece de novo.'),
    el('div.linha',
      el('button', { onclick: async () => { await navigator.clipboard.writeText(texto).catch(() => {}); recado('Copiado.'); } }, 'Copiar'),
      el('a.botao', { href: `https://wa.me/?text=${encodeURIComponent(texto)}`, target: '_blank', rel: 'noopener' }, 'Enviar por WhatsApp'),
      ...botaoEmail({ modelo: 'acesso', conta: r.slug, senha: r.senha })));
}
async function gavetaContas(aviso = null) {
  const contas = await api('/api/dev/contas');
  const slug = el('input', { placeholder: 'ex.: imago', autocapitalize: 'none', spellcheck: false, maxlength: 40 });
  const nome = el('input', { placeholder: 'ex.: IMAGO Radiologia', maxlength: 80 });
  const dev = el('input', { type: 'checkbox' });
  // o identificador sai do nome enquanto ninguém mexeu nele
  let slugMexido = false;
  slug.addEventListener('input', () => { slugMexido = true; });
  nome.addEventListener('input', () => { if (!slugMexido) slug.value = nome.value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40); });
  const criar = el('button.principal', { onclick: () => agir(criar, async () => {
    const r = await api('/api/dev/contas', { metodo: 'POST', corpo: { slug: slug.value, nome: nome.value, desenvolvedor: dev.checked } });
    gavetaContas(caixaSenha(r, `Conta criada: ${r.nome}`));
  }) }, 'Criar conta');
  abrirGaveta('Contas', el('div',
    aviso,
    el('div.secao', { style: 'margin-top:0' }, el('h3', { style: 'margin-bottom:10px' }, 'Nova conta'),
      el('p.suave.pequeno', { style: 'margin-bottom:12px' }, 'Cada conta tem as próprias operações, locais e entregadores, e não enxerga as outras.'),
      campo('Nome', nome), campo('Identificador (é o que se digita em "Conta" para entrar)', slug),
      el('label.linha', { style: 'color:var(--tinta);font-size:15px;margin-bottom:14px' }, dev, 'Também pode criar contas (desenvolvedor)'),
      criar),
    el('div.secao', el('h3', { style: 'margin-bottom:10px' }, plural(contas.length, 'conta', 'contas')),
      el('div.lista', contas.map((k) => el('div.item',
        el('div.corpo', el('div.titulo', k.nome), el('div.sub', [k.slug, `desde ${dataBR(k.criado_em)}`, k.ultimo_acesso_em ? `último acesso ${dataBR(k.ultimo_acesso_em)}` : 'nunca entrou'].join(' · '))),
        k.desenvolvedor ? el('span.etiqueta.marca', 'Desenvolvedor') : null,
        k.senha_provisoria ? el('span.etiqueta.alerta', 'Senha provisória') : null,
        el('button', { onclick: (ev) => agir(ev.currentTarget, async () => {
          if (!confirm(`Gerar senha nova para "${k.nome}"? A senha atual para de funcionar.`)) return;
          const r = await api(`/api/dev/contas/${k.slug}/senha`, { metodo: 'POST' });
          gavetaContas(caixaSenha(r, `Senha nova: ${r.nome}`));
        }) }, 'Nova senha')))))));
}

// ── Configurações da própria conta ──────────────────────────────────────────
// ── Usuários da conta (o administrador da conta vê) ─────────────────────────
const PAPEIS = { administrador: 'Administrador', operador: 'Operador' };
/** Dados de acesso recém-gerados de um usuário: aparecem uma vez, com Copiar, WhatsApp e e-mail. */
function caixaSenhaUsuario(r, titulo) {
  const texto = `Vapt: ${location.origin}/entrar
Conta: ${r.conta}
Usuário: ${r.login}
Senha: ${r.senha}`;
  return el('div.cartao.pilha', { style: 'margin-bottom:14px;border-color:var(--marca)' },
    el('h3', titulo),
    el('p', 'Conta: ', el('b', r.conta), el('br'), 'Usuário: ', el('b', r.login), el('br'), 'Senha: ', el('b', { style: 'font-family:ui-monospace,monospace;font-size:17px' }, r.senha)),
    el('p.suave.pequeno', 'Senha provisória: vale para o primeiro acesso, quando a pessoa escolhe a dela. Anote ou envie agora: ela não aparece de novo.'),
    el('div.linha',
      el('button', { onclick: async () => { await navigator.clipboard.writeText(texto).catch(() => {}); recado('Copiado.'); } }, 'Copiar'),
      el('a.botao', { href: `https://wa.me/?text=${encodeURIComponent(texto)}`, target: '_blank', rel: 'noopener' }, 'Enviar por WhatsApp'),
      ...botaoEmail({ modelo: 'acesso', conta: r.conta, usuario: r.login, senha: r.senha })));
}
async function gavetaUsuarios(eu, aviso = null) {
  const usuarios = await api('/api/usuarios');
  const nome = el('input', { placeholder: 'ex.: Júlia Souza', maxlength: 80 });
  const login = el('input', { placeholder: 'ex.: julia', autocapitalize: 'none', spellcheck: false, maxlength: 40 });
  // sugere o login a partir do primeiro nome
  nome.addEventListener('input', () => { if (!login.dataset.mexeu) login.value = nome.value.trim().split(/\s+/)[0].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9._-]/g, ''); });
  login.addEventListener('input', () => { login.dataset.mexeu = '1'; });
  const papel = el('select', el('option', { value: 'operador' }, 'Operador: usa o painel'), el('option', { value: 'administrador' }, 'Administrador: também gerencia usuários'));
  const criar = el('button.principal', { onclick: () => agir(criar, async () => {
    const r = await api('/api/usuarios', { metodo: 'POST', corpo: { nome: nome.value, login: login.value, papel: papel.value } });
    gavetaUsuarios(eu, caixaSenhaUsuario(r, `Usuário criado: ${r.nome}`));
  }) }, 'Criar usuário');
  const linha = (u) => {
    const eh = u.id === eu.usuario.id;
    const novaS = el('button', { onclick: () => agir(novaS, async () => {
      if (!confirm(`Gerar senha nova para ${u.nome}? A senha atual deixa de valer.`)) return;
      const r = await api(`/api/usuarios/${u.id}/senha`, { metodo: 'POST' });
      gavetaUsuarios(eu, caixaSenhaUsuario(r, `Senha nova: ${r.nome}`));
    }) }, 'Senha nova');
    const trocarPapel = el('button', { onclick: () => agir(trocarPapel, async () => {
      await api(`/api/usuarios/${u.id}`, { metodo: 'PATCH', corpo: { papel: u.papel === 'administrador' ? 'operador' : 'administrador' } });
      gavetaUsuarios(eu);
    }) }, u.papel === 'administrador' ? 'Tornar operador' : 'Tornar administrador');
    const ativar = el('button' + (u.ativo ? '.perigo' : ''), { onclick: () => agir(ativar, async () => {
      if (u.ativo && !confirm(`Desativar ${u.nome}? A pessoa perde o acesso na hora.`)) return;
      await api(`/api/usuarios/${u.id}`, { metodo: 'PATCH', corpo: { ativo: !u.ativo } });
      gavetaUsuarios(eu);
    }) }, u.ativo ? 'Desativar' : 'Reativar');
    return el('div.item', { style: 'flex-wrap:wrap' + (u.ativo ? '' : ';opacity:.6') },
      el('div.corpo', el('div.titulo', u.nome, eh ? el('span.suave', ' (você)') : null),
        el('div.sub', [`usuário ${u.login}${u.principal ? ' (acesso principal)' : ''}`, PAPEIS[u.papel], u.ativo ? null : 'desativado',
          u.ultimo_acesso_em ? `último acesso ${new Date(u.ultimo_acesso_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : 'nunca entrou'].filter(Boolean).join(' · '))),
      eh ? null : el('div.linha', { style: 'gap:6px' }, u.ativo ? novaS : null, u.ativo ? trocarPapel : null, ativar));
  };
  abrirGaveta('Usuários da conta', el('div',
    aviso,
    el('p.suave', { style: 'margin-bottom:14px' }, 'Todos os usuários trabalham nas mesmas operações, locais, entregas e rotas da conta, cada um com o seu login. Cada alteração fica registrada com o nome de quem fez.'),
    el('div.lista', usuarios.map(linha)),
    el('div.secao', el('h3', { style: 'margin-bottom:10px' }, 'Novo usuário'),
      campo('Nome da pessoa', nome), campo('Usuário (login)', login), campo('Papel', papel), criar)));
}

/** Quem fez o quê: as últimas alterações da conta, pelo painel. */
async function gavetaHistorico() {
  const lista = await api('/api/alteracoes?limite=200');
  const quando = (d) => new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  const alvo = (d) => [d.nome, d.login, d.entregas != null ? plural(d.entregas, 'entrega', 'entregas') : null, d.rotas != null && typeof d.rotas === 'number' ? plural(d.rotas, 'rota', 'rotas') : null].filter(Boolean).join(' · ');
  abrirGaveta('Histórico de alterações', el('div',
    el('p.suave', { style: 'margin-bottom:14px' }, 'As últimas alterações feitas pelo painel, com o nome de quem fez. O que o entregador registra na rua fica na própria entrega.'),
    lista.length ? el('div.lista', lista.map((a) => el('div.item', el('div.corpo', el('div.titulo', a.acao, alvo(a.detalhe) ? el('span.suave', ` · ${alvo(a.detalhe)}`) : null),
      el('div.sub', `${a.usuario || 'sem nome'} · ${quando(a.em)}`)))))
      : el('div.vazio', 'Nenhuma alteração registrada ainda.')));
}

function gavetaConfiguracoes(eu, primeiroAcesso = false) {
  const conta = eu.conta, usuario = eu.usuario;
  const atual = el('input', { type: 'password', autocomplete: 'current-password' });
  const nova = el('input', { type: 'password', autocomplete: 'new-password', minlength: 8 });
  const repetir = el('input', { type: 'password', autocomplete: 'new-password', minlength: 8 });
  const salvar = el('button.principal', { onclick: () => agir(salvar, async () => {
    if (nova.value !== repetir.value) throw new Error('As duas senhas novas não são iguais.');
    await api('/api/conta/senha', { metodo: 'POST', corpo: { atual: atual.value, nova: nova.value } });
    usuario.senha_provisoria = false;
    fecharGaveta();
    recado('Senha trocada.');
  }) }, 'Trocar senha');
  abrirGaveta(primeiroAcesso ? 'Crie sua senha' : 'Configurações', el('div',
    el('div.entre', { style: 'margin-bottom:14px' }, el('p.suave.pequeno', `${usuario.nome} (usuário ${usuario.login}, ${PAPEIS[usuario.papel].toLowerCase()}) · conta ${conta.slug}`), el('button', { onclick: sair }, 'Sair')),
    !primeiroAcesso ? el('div.secao', { style: 'margin-top:0' }, el('h3', { style: 'margin-bottom:6px' }, 'Equipe'),
      el('p.suave.pequeno', { style: 'margin-bottom:10px' }, usuario.papel === 'administrador' ? 'Cada pessoa com o seu login, nos mesmos dados da conta.' : 'Quem mexeu no quê, pelo painel.'),
      el('div.linha', usuario.papel === 'administrador' ? el('button', { onclick: () => gavetaUsuarios(eu) }, 'Usuários da conta') : null,
        el('button', { onclick: () => gavetaHistorico() }, 'Histórico de alterações'))) : null,
    conta.desenvolvedor && !primeiroAcesso ? el('div.secao', { style: 'margin-top:0' }, el('h3', { style: 'margin-bottom:6px' }, 'Contas'),
      el('p.suave.pequeno', { style: 'margin-bottom:10px' }, 'Criar contas para outras pessoas e gerar senha provisória.'),
      el('button', { onclick: () => gavetaContas() }, 'Gerenciar contas')) : null,
    el('div.secao', { style: 'margin-top:0' }, el('h3', { style: 'margin-bottom:10px' }, 'Trocar senha'),
      primeiroAcesso ? el('p.aviso', { style: 'margin-bottom:12px' }, 'Você está com a senha provisória que recebeu. Escolha a sua para continuar usando.') : null,
      campo(primeiroAcesso ? 'Senha que você recebeu' : 'Senha atual', atual),
      campo('Senha nova (pelo menos 8 caracteres)', nova), campo('Repita a senha nova', repetir), salvar)));
  atual.focus();
}

// ── partida ─────────────────────────────────────────────────────────────────
agir(null, async () => {
  const eu = await api('/api/eu');
  // no topo: quem está usando (e a conta, quando não é o acesso principal). Abre as configurações.
  document.getElementById('conta').textContent = eu.usuario.principal ? eu.conta.nome : `${eu.usuario.nome} · ${eu.conta.nome}`;
  document.getElementById('menu-conta').addEventListener('click', () => gavetaConfiguracoes(eu));
  // ainda com a senha provisória (fechou a tela de entrada no meio): pede a senha nova antes de qualquer coisa
  if (eu.usuario.senha_provisoria) gavetaConfiguracoes(eu, true);
  await carregarOperacoes();
  irPara('inicio');
  ligarAoVivo();
});
