// Página do entregador: abre pelo link, no celular, sem senha. Mostra as paradas em ordem, registra o que
// aconteceu em cada entrega, manda a posição para a central (se ele ligar) e guarda o registro quando falta sinal.
import { api, el, recado, agir, dataBR, plural, linkMapa, linkWaze, linksGoogle, tempoTexto, horaMin, horariosTexto, icone, DESFECHOS } from '/assets/comum.js';

const codigo = location.pathname.split('/e/')[1];
const tela = document.getElementById('tela');
const folhaRaiz = document.getElementById('folha-raiz');
let rota;

// ── aplicativo no celular ───────────────────────────────────────────────────
// A página pode ser instalada como atalho na tela inicial (abre em tela cheia, direto nesta rota) e, com o
// service worker, abre mesmo sem sinal. Nada disso é obrigatório: no navegador comum funciona igual.
document.getElementById('manifesto').href = `/e/${codigo}/manifesto.webmanifest`;
const doApp = /^g\.([\w-]+)\.\d+$/.exec(codigo)?.[1];
if (doApp) { const v = document.getElementById('volta'); v.href = `/m/${doApp}`; v.replaceChildren(icone('volta'), 'Minhas rotas'); v.hidden = false; }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { /* sem service worker: só não abre offline */ });
let convite = null;
const caixaInstalar = el('div');
addEventListener('beforeinstallprompt', (ev) => {
  ev.preventDefault();
  convite = ev;
  caixaInstalar.replaceChildren(el('div.cartao.entre', el('p.suave.pequeno', { style: 'flex:1;min-width:160px' }, doApp ? 'Deixe o Vapt na tela inicial do celular.' : 'Deixe a rota na tela inicial do celular, como um aplicativo.'),
    el('button', { onclick: async () => { convite.prompt(); await convite.userChoice; convite = null; caixaInstalar.replaceChildren(); } }, icone('celular'), 'Instalar')));
});
addEventListener('appinstalled', () => caixaInstalar.replaceChildren());

// ── fila de registros sem sinal ─────────────────────────────────────────────
// Sem conexão, o registro fica guardado no celular e a tela já mostra a entrega como registrada. Assim que o
// sinal volta, a fila é enviada na ordem. Nada se perde se a página for fechada: a fila fica no aparelho.
const CHAVE_FILA = `despacho.fila.${codigo}`;
const lerFila = () => { try { return JSON.parse(localStorage.getItem(CHAVE_FILA) || '[]'); } catch { return []; } };
function gravarFila(fila) {
  try { localStorage.setItem(CHAVE_FILA, JSON.stringify(fila)); return true; }
  catch {
    // sem espaço (fotos): guarda sem as fotos, que são opcionais
    try { localStorage.setItem(CHAVE_FILA, JSON.stringify(fila.map((i) => ({ ...i, corpo: { ...i.corpo, foto: '' } })))); return true; } catch { return false; }
  }
}
/** Mostra na tela, como já registradas, as entregas que estão na fila esperando sinal. */
function aplicarFila() {
  const fila = lerFila();
  for (const p of rota.paradas) for (const e of p.entregas) {
    const item = fila.find((i) => i.id === e.id || i.ids?.includes(e.id));
    if (!item || e.estado !== 'em_rota') continue;
    Object.assign(e, { estado: item.corpo.desfecho === 'entregue' ? 'entregue' : 'falhou', desfecho: item.corpo.desfecho, recebido_por: item.corpo.recebido_por, aguardando: true });
  }
}
let enviando = false;
async function enviarFila() {
  if (enviando) return;
  enviando = true;
  try {
    let mandou = false;
    for (const item of lerFila()) {
      try {
        const r = item.ids ? await api(`/api/e/${codigo}/desfechos`, { metodo: 'POST', corpo: { ...item.corpo, entrega_ids: item.ids } })
          : await api(`/api/e/${codigo}/entregas/${item.id}/desfecho`, { metodo: 'POST', corpo: item.corpo });
        if (r.reordenando) recarregarEmBreve();
      } catch (e) {
        if (e.semConexao) break; // continua sem sinal: tenta de novo depois
        recado(`${item.nome}: ${e.message}`, true); // o servidor recusou (já tinha sido registrada, rota mudou): sai da fila
      }
      gravarFila(lerFila().filter((i) => i.id !== item.id));
      mandou = true;
    }
    if (mandou) { if (!lerFila().length) recado('Registros enviados.'); await carregar(); }
  } finally { enviando = false; }
}
addEventListener('online', enviarFila);
setInterval(enviarFila, 20_000);

// ── carregar e desenhar ─────────────────────────────────────────────────────
const CHAVE_ROTA = `despacho.rota.${codigo}`;
async function carregar() {
  try {
    rota = await api(`/api/e/${codigo}`);
    try { localStorage.setItem(CHAVE_ROTA, JSON.stringify(rota)); } catch { /* sem espaço: segue sem cópia */ }
  } catch (e) {
    // sem sinal: segue com o que já estava na tela (ou com a última cópia guardada no aparelho)
    if (!rota && e.semConexao) { try { rota = JSON.parse(localStorage.getItem(CHAVE_ROTA)); } catch { /* sem cópia */ } }
    if (!rota) return tela.replaceChildren(el('div.cartao.pilha', el('h2', 'Não foi possível abrir a rota'), el('p.suave', e.message), el('div', el('button', { onclick: carregar }, 'Tentar de novo'))));
  }
  aplicarFila();
  desenhar();
}

/** O servidor está refazendo a ordem do que falta: busca a rota de novo em instantes (sem mexer em folha aberta). */
function recarregarEmBreve() {
  for (const ms of [3000, 10_000, 25_000]) setTimeout(() => { if (!folhaRaiz.children.length) carregar(); }, ms);
}

let feitasAbertas = false; // se a lista de paradas concluídas está aberta (não fecha sozinha a cada atualização)
const paradaAberta = (p) => p.entregas.some((e) => e.estado === 'em_rota');

function desenhar() {
  const todas = rota.paradas.flatMap((p) => p.entregas);
  const feitas = todas.filter((e) => e.estado !== 'em_rota').length + rota.paradas.reduce((s, p) => s + p.tentativas.length, 0);
  const total = todas.length + rota.paradas.reduce((s, p) => s + p.tentativas.length, 0);
  document.getElementById('titulo').textContent = `${rota.nome} · ${dataBR(rota.dia)}`;
  document.getElementById('progresso').textContent = `${feitas} de ${total}`;
  document.getElementById('barra').style.width = `${total ? (100 * feitas) / total : 0}%`;
  document.title = rota.nome;

  const proxima = rota.paradas.findIndex(paradaAberta);
  const fim = proxima === -1;
  const naFila = lerFila().reduce((s, i) => s + (i.ids?.length ?? 1), 0);
  if (fim && !naFila) desligarLocalizacao(false);
  const numeradas = rota.paradas.map((p, i) => [p, i]);
  const depois = numeradas.filter(([p, i]) => paradaAberta(p) && i !== proxima);
  const concluidas = numeradas.filter(([p]) => !paradaAberta(p));
  // As paradas que faltam, de uma vez, no Google Maps (ele aceita até 10 destinos; o resto fica para a próxima leva).
  const faltam = rota.paradas.filter(paradaAberta);
  const leva = linksGoogle(faltam.filter((p) => p.lat != null || p.endereco))[0];
  const gavetaFeitas = concluidas.length && !fim ? el('details.feitas', { open: feitasAbertas, ontoggle: (ev) => { feitasAbertas = ev.target.open; } },
    el('summary', plural(concluidas.length, 'parada concluída', 'paradas concluídas')), el('div.pilha', concluidas.map(([p, i]) => cartaoParada(p, i, 'feita')))) : null;
  // a ação da parada da vez fica presa embaixo: registrar todas as entregas dela, ou a única que falta
  const daVez = fim ? [] : rota.paradas[proxima].entregas.filter((e) => e.estado === 'em_rota');
  tela.replaceChildren(el('div.pilha',
    naFila ? el('p.aviso', `${plural(naFila, 'registro guardado', 'registros guardados')} no celular, esperando sinal para enviar. Pode continuar a rota.`) : null,
    fim && !naFila ? el('p.aviso.ok', 'Rota concluída. Todas as entregas foram registradas.') : null,
    !fim ? caixaLocalizacao : null,
    !fim ? el('p.rotulo', { style: 'margin-top:6px' }, 'Próxima parada') : null,
    !fim ? cartaoParada(rota.paradas[proxima], proxima, 'vez') : null,
    depois.length ? el('div.entre', { style: 'margin-top:10px' },
      el('p.rotulo', `Depois · ${[plural(depois.length, 'parada', 'paradas'), feitas === 0 && rota.km ? `${String(rota.km).replace('.', ',')} km` : null, feitas === 0 && rota.minutos ? `${tempoTexto(rota.minutos * 60)} dirigindo` : null].filter(Boolean).join(' · ')}`),
      leva && leva.ate > 1 ? el('a.pequeno', { href: leva.url, target: '_blank', rel: 'noopener' }, `Abrir esta e as próximas ${leva.ate - 1} no mapa`) : null) : null,
    depois.map(([p, i]) => cartaoParada(p, i, 'depois')),
    gavetaFeitas,
    fim ? concluidas.map(([p, i]) => cartaoParada(p, i, 'feita')) : null,
    caixaInstalar),
    daVez.length ? el('div.acao-fixa', el('div', el('button.principal.botao-grande', { onclick: () => abrirFolha(daVez, rota.paradas[proxima]) },
      icone('certo'), daVez.length > 1 ? `Registrar todas (${daVez.length})` : 'Registrar entrega'))) : null);
}

const expandidas = new Set(); // paradas seguintes que o entregador abriu para ver (continuam abertas a cada atualização)

/**
 * Uma parada. `modo`: 'vez' (a da vez: tudo à mostra, com o caminho em destaque), 'depois' (recolhida: toca para
 * ver quem recebe e registrar) ou 'feita'.
 */
function cartaoParada(p, i, modo) {
  const abertas = p.entregas.filter((e) => e.estado === 'em_rota');
  const vez = modo === 'vez', recolhida = modo === 'depois' && !expandidas.has(p.local_id);
  const chips = [
    p.chegada_min != null && modo !== 'feita' ? el('span.etiqueta.marca', `Chegada ${horaMin(p.chegada_min)}`) : null,
    p.horarios?.length && modo !== 'feita' ? el('span.etiqueta', `Recebe ${horariosTexto(p.horarios)}`) : null,
    modo === 'depois' ? el('span.etiqueta', plural(abertas.length, 'entrega', 'entregas')) : null,
    p.adiada && modo !== 'feita' ? el('span.etiqueta.alerta', 'Deixada para depois.') : null,
    p.fora_do_horario && modo !== 'feita' ? el('span.etiqueta.erro', 'Chega com o local fechado') : null,
    p.espera_s >= 120 && modo !== 'feita' ? el('span.etiqueta.alerta', `Chega ${tempoTexto(p.espera_s)} antes de abrir`) : null,
  ].filter(Boolean);
  const alternar = () => { if (expandidas.has(p.local_id)) expandidas.delete(p.local_id); else expandidas.add(p.local_id); desenhar(); };
  return el('section.parada' + (modo === 'feita' ? '.feita' : '') + (vez ? '.proxima' : '') + (modo === 'depois' ? '.compacta' + (recolhida ? '' : '.aberta') : ''), { id: `parada-${i}` },
    el('header', modo === 'depois' ? { onclick: alternar, role: 'button', 'aria-expanded': String(!recolhida) } : {}, el('span.ordem', i + 1),
      el('div', { style: 'flex:1;min-width:0' }, el('h2', p.nome),
        el('p.suave.pequeno', [p.endereco, p.cidade].filter(Boolean).join(' · ') || null),
        p.observacao && !recolhida ? el('p.pequeno', { style: 'margin-top:4px' }, p.observacao) : null,
        p.ponto_aproximado && vez ? el('p.pequeno', { style: 'margin-top:4px;color:var(--alerta)' }, 'Local sem ponto exato no mapa: confira o endereço ao chegar.') : null,
        chips.length ? el('div.chips', chips) : null),
      modo === 'depois' ? el('span.seta', icone('seta')) : null),
    recolhida || modo === 'feita' ? null : el('div.caminho',
      el('a.botao' + (vez ? '.principal.botao-grande.cheio' : ''), { href: linkMapa(p), target: '_blank', rel: 'noopener' }, vez ? icone('navegar') : null, vez ? 'Navegar' : 'Abrir no mapa'),
      el('a.botao', { href: linkWaze(p), target: '_blank', rel: 'noopener' }, 'Waze'),
      // chegou e não dá para entregar agora (fechado, quem recebe saiu): a parada vai para o fim desta rota
      vez && !p.adiada && rota.paradas.some((x) => x !== p && !x.adiada && paradaAberta(x)) ? el('button', { onclick: (ev) => agir(ev.currentTarget, async () => {
        if (!confirm(`Deixar "${p.nome}" para o fim da rota?`)) return;
        await api(`/api/e/${codigo}/paradas/${p.local_id}/adiar`, { metodo: 'POST' });
        recado('Parada deixada para depois: foi para o fim da rota.');
        await carregar();
        scrollTo({ top: 0 });
      }) }, 'Deixar para depois') : null),
    // nas paradas seguintes, o registro de todas de uma vez fica dentro do cartão (na da vez, ele está preso embaixo)
    modo === 'depois' && !recolhida && abertas.length > 1 ? el('div.todas', el('button.botao-grande', { onclick: () => abrirFolha(abertas, p) }, `Registrar todas (${abertas.length})`)) : null,
    recolhida ? null : p.entregas.map((e) => el('div.entrega',
      el('div.corpo', el('div', { style: 'font-weight:600' }, e.nome),
        el('div.suave.pequeno', [e.complemento, e.quantidade > 1 ? `${e.quantidade} volumes` : null, e.descricao].filter(Boolean).join(' · ') || null),
        e.estado === 'entregue' ? el('div.pequeno', { style: 'color:var(--ok)' }, `Entregue a ${e.recebido_por}`) : null,
        e.estado === 'falhou' ? el('div.pequeno', { style: 'color:var(--erro)' }, DESFECHOS[e.desfecho]) : null,
        e.aguardando ? el('div.pequeno', { style: 'color:var(--alerta)' }, 'Guardado no celular, esperando sinal') : null),
      e.estado === 'em_rota' && e.telefone ? el('a.botao', { href: `tel:${e.telefone.replace(/[^\d+]/g, '')}`, 'aria-label': `Ligar para ${e.nome}` }, icone('telefone')) : null,
      e.estado === 'em_rota' ? el('button', { onclick: () => abrirFolha([e], p) }, 'Registrar') : null)),
    recolhida ? null : p.tentativas.map((t) => el('div.entrega', el('div.corpo', el('div.suave', t.nome), el('div.pequeno', { style: 'color:var(--alerta)' }, DESFECHOS[t.desfecho])))));
}

// ── localização ─────────────────────────────────────────────────────────────
// O entregador decide: ligando, o celular manda a posição a cada 10 segundos e a central vê onde ele está.
// Para quando ele desliga ou quando a rota termina. O navegador só manda com esta página aberta e a tela acesa,
// por isso a página pede ao celular para não apagar a tela enquanto a localização está ligada.
const CHAVE_LOC = `despacho.loc.${codigo}`;
const caixaLocalizacao = el('div.loc');
let vigia = null, ultimoEnvio = 0, trava = null, estadoLoc = 'desligada', ultimaPos = null;
/** Onde o celular está agora, para acompanhar o registro da entrega. Vazio se a localização está desligada. */
const posicaoAgora = () => (vigia != null && ultimaPos && Date.now() - ultimaPos.em < 120_000 ? { lat: ultimaPos.lat, lng: ultimaPos.lng, precisao: ultimaPos.precisao } : {});
function desenharLocalizacao() {
  const [titulo, detalhe, temChave] = {
    desligada: ['Localização desligada', 'Ligue para a central acompanhar a rota.', true],
    ligando: ['Procurando sua posição...', 'Pode levar alguns segundos.', true],
    ligada: ['Localização ligada', 'Deixe esta tela aberta: com a tela apagada o celular para de enviar.', true],
    negada: ['Localização bloqueada', 'Libere a permissão do navegador para este site e ligue de novo.', true],
    sem_sinal: ['Sem GPS ou sem sinal', 'O celular continua tentando.', true],
    sem_suporte: ['Localização indisponível', 'Este navegador não informa a localização.', false],
    insegura: ['Localização indisponível', 'Só funciona quando o sistema é aberto por um endereço seguro (https).', false],
  }[estadoLoc];
  const ligado = vigia != null;
  caixaLocalizacao.className = 'loc' + (estadoLoc === 'ligada' ? ' ligada' : '');
  caixaLocalizacao.replaceChildren(
    el('div.corpo', el('div.titulo', titulo), el('div.suave.pequeno', detalhe)),
    temChave ? el('button.chave', { role: 'switch', 'aria-checked': String(ligado), 'aria-label': 'Compartilhar localização', onclick: () => (ligado ? desligarLocalizacao(true) : ligarLocalizacao()) }) : null);
}
async function segurarTela() {
  try { trava = await navigator.wakeLock?.request('screen'); } catch { /* o celular não deixou: segue sem */ }
}
function ligarLocalizacao() {
  if (!('geolocation' in navigator)) { estadoLoc = 'sem_suporte'; return desenharLocalizacao(); }
  if (!isSecureContext) { estadoLoc = 'insegura'; return desenharLocalizacao(); }
  if (vigia != null) return;
  estadoLoc = 'ligando';
  desenharLocalizacao();
  try { localStorage.setItem(CHAVE_LOC, '1'); } catch { /* sem espaço */ }
  vigia = navigator.geolocation.watchPosition((p) => {
    estadoLoc = 'ligada';
    ultimaPos = { lat: p.coords.latitude, lng: p.coords.longitude, precisao: p.coords.accuracy, em: Date.now() };
    desenharLocalizacao();
    if (Date.now() - ultimoEnvio < 10_000) return;
    ultimoEnvio = Date.now();
    // posição perdida não se guarda nem se reenvia: a próxima já vale mais
    api(`/api/e/${codigo}/posicao`, { metodo: 'POST', corpo: { lat: p.coords.latitude, lng: p.coords.longitude, precisao: p.coords.accuracy } }).catch(() => {});
  }, (erro) => {
    estadoLoc = erro.code === 1 ? 'negada' : 'sem_sinal';
    if (erro.code === 1) desligarLocalizacao(false, 'negada');
    desenharLocalizacao();
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30_000 });
  segurarTela();
}
function desligarLocalizacao(esquecer, estado = 'desligada') {
  if (vigia != null) navigator.geolocation.clearWatch(vigia);
  vigia = null;
  ultimaPos = null;
  trava?.release().catch(() => {});
  trava = null;
  estadoLoc = estado;
  if (esquecer) localStorage.removeItem(CHAVE_LOC);
  desenharLocalizacao();
}
desenharLocalizacao();

function fecharFolha() { folhaRaiz.replaceChildren(); }

/** Reduz a foto no próprio celular antes de enviar (lado maior com 1280 px, JPEG). */
async function reduzirFoto(arquivo) {
  const img = await createImageBitmap(arquivo);
  const escala = Math.min(1, 1280 / Math.max(img.width, img.height));
  const tela2 = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * escala), height: Math.round(img.height * escala) });
  tela2.getContext('2d').drawImage(img, 0, 0, tela2.width, tela2.height);
  return tela2.toDataURL('image/jpeg', 0.78);
}

/**
 * Quadro de assinatura: a pessoa assina com o dedo na tela. O desenho é guardado em PNG só se alguém tiver
 * riscado algo; o quadro em branco não vira assinatura.
 */
function quadroAssinatura() {
  const tela = el('canvas.assinatura', { width: 600, height: 240, 'aria-label': 'Quadro para assinar com o dedo' });
  const ctx = tela.getContext('2d');
  ctx.lineWidth = 3.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0d0422';
  let riscou = false, ultimo = null;
  const ponto = (ev) => {
    const r = tela.getBoundingClientRect();
    return [(ev.clientX - r.left) * tela.width / r.width, (ev.clientY - r.top) * tela.height / r.height];
  };
  tela.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    tela.setPointerCapture(ev.pointerId);
    ultimo = ponto(ev);
    ctx.beginPath(); ctx.arc(ultimo[0], ultimo[1], 1.6, 0, Math.PI * 2); ctx.fillStyle = '#0d0422'; ctx.fill();
    riscou = true; aviso.hidden = true;
  });
  tela.addEventListener('pointermove', (ev) => {
    if (!ultimo) return;
    ev.preventDefault();
    const p = ponto(ev);
    ctx.beginPath(); ctx.moveTo(ultimo[0], ultimo[1]); ctx.lineTo(p[0], p[1]); ctx.stroke();
    ultimo = p;
  });
  const soltar = () => { ultimo = null; };
  tela.addEventListener('pointerup', soltar);
  tela.addEventListener('pointercancel', soltar);
  const aviso = el('span.dica-assinatura', 'Assine aqui com o dedo');
  const limpar = el('button.liso.pequeno', { onclick: () => { ctx.clearRect(0, 0, tela.width, tela.height); riscou = false; aviso.hidden = false; } }, 'Limpar');
  return {
    no: el('div.quadro-assinatura', tela, aviso, el('div.entre', { style: 'margin-top:6px' }, el('span.suave.pequeno', 'Opcional'), limpar)),
    valor: () => (riscou ? tela.toDataURL('image/png') : ''),
  };
}

/** Folha de registro. `lista` tem uma entrega, ou todas as que estão em aberto na parada. */
function abrirFolha(lista, parada) {
  const varias = lista.length > 1, lista0 = lista[0];
  const marcadas = new Set(lista.map((e) => e.id));
  let escolhido = 'entregue', foto = '';
  const recebido = el('input', { placeholder: 'Nome de quem recebeu', autocomplete: 'off' });
  const obs = el('input', { placeholder: 'Observação (opcional)', autocomplete: 'off' });
  // Mudou de lugar: o que a recepção disse sobre o novo endereço vai junto do registro e aparece no painel, na
  // entrega que voltou para "sem local". Entregue em outro lugar: o entregador foi até o novo endereço e entregou.
  const novoLugar = el('input', { placeholder: 'Nome da clínica ou endereço novo', autocomplete: 'off' });
  // O lugar novo vira o destino da entrega: se já é parada desta rota (ou de outra), ela vai para lá sozinha;
  // se não, o entregador escolhe incluir nesta rota ou deixar para a próxima.
  let destino = null; // lugar escolhido da lista ({ id, nome, nesta_rota, rota_nome, no_mapa })
  let incluir = true;
  const sugestoes = el('div.filtros', { style: 'margin-top:8px' });
  const efeito = el('p.suave.pequeno', { style: 'margin-top:8px' });
  const bIncluir = el('button', { onclick: () => { incluir = true; mostrarEfeito(); } }, 'Incluir nesta rota');
  const bDepois = el('button', { onclick: () => { incluir = false; mostrarEfeito(); } }, 'Deixar para outra rota');
  const escolhaDestino = el('div.opcoes', { style: 'margin-top:8px' }, bIncluir, bDepois);
  function mostrarEfeito() {
    const texto = novoLugar.value.trim();
    const jaTem = destino && (destino.nesta_rota || destino.rota_nome);
    escolhaDestino.hidden = !texto || !!jaTem;
    bIncluir.setAttribute('aria-pressed', String(incluir));
    bDepois.setAttribute('aria-pressed', String(!incluir));
    efeito.textContent = !texto ? '' : destino?.nesta_rota ? `${destino.nome} já é parada desta rota: a entrega passa para lá.`
      : destino?.rota_nome ? `${destino.nome} já está na ${destino.rota_nome}: a entrega vai para essa rota.`
      : incluir ? (destino && !destino.no_mapa ? 'Esse lugar ainda não tem ponto no mapa: a entrega fica para a próxima rota.' : destino ? 'Vira uma parada nova desta rota, na melhor posição.' : 'Se o endereço for achado no mapa, vira parada desta rota; senão, fica para a próxima.')
      : 'A entrega fica na fila, já com o endereço novo, para a próxima rota.';
  }
  const desenharSugestoes = (lista) => sugestoes.replaceChildren(...lista.map((l) => el('button', { 'aria-pressed': String(destino?.id === l.id), onclick: () => { destino = l; novoLugar.value = l.nome; desenharSugestoes(lista); mostrarEfeito(); } },
    l.nome, l.nesta_rota ? el('span.suave.pequeno', ' · nesta rota') : l.rota_nome ? el('span.suave.pequeno', ` · ${l.rota_nome}`) : l.conhecido ? el('span.suave.pequeno', ' · já atendeu aqui') : null)));
  let espera = null, pedido = 0;
  const buscarDestinos = () => {
    if (varias) return;
    clearTimeout(espera);
    espera = setTimeout(async () => {
      const n = ++pedido;
      try {
        const lista = await api(`/api/e/${codigo}/entregas/${lista0.id}/destinos?busca=${encodeURIComponent(novoLugar.value.trim())}`);
        if (n === pedido) desenharSugestoes(lista);
      } catch { /* sem sinal: vale o que foi escrito */ }
    }, 250);
  };
  novoLugar.addEventListener('input', () => { destino = null; mostrarEfeito(); buscarDestinos(); });
  const blocoMudou = el('div.campo', el('label', 'Para onde mudou'), novoLugar, sugestoes, escolhaDestino, efeito);
  const outroLugar = el('input', { placeholder: 'Onde entregou (nome do local ou endereço)', autocomplete: 'off' });
  const campoOutro = el('div.campo', { hidden: true }, el('label', 'Entregue em'), outroLugar);
  const botaoOutro = el('button.liso.pequeno', { onclick: () => { campoOutro.hidden = !campoOutro.hidden; botaoOutro.textContent = campoOutro.hidden ? 'Entreguei em outro endereço' : 'Entreguei no endereço da rota'; if (!campoOutro.hidden) outroLugar.focus(); else outroLugar.value = ''; } }, 'Entreguei em outro endereço');
  const previa = el('div');
  const assinatura = quadroAssinatura();
  const entradaFoto = el('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
  entradaFoto.addEventListener('change', () => agir(null, async () => {
    if (!entradaFoto.files[0]) return;
    foto = await reduzirFoto(entradaFoto.files[0]);
    previa.replaceChildren(el('img.previa', { src: foto, alt: 'Foto do comprovante' }));
  }));
  // quem já recebeu outra entrega nesta parada: um toque repete o nome
  const jaReceberam = [...new Set(parada.entregas.filter((e) => e.estado === 'entregue' && e.recebido_por).map((e) => e.recebido_por))].slice(0, 3);
  // Atalhos para não digitar em toda entrega: quem já recebeu nesta parada, o próprio destinatário e os papéis
  // de sempre. O papel entra com vírgula para o nome ser completado ("Recepção, Ana"); sem nome, vale só o papel.
  const papel = (rotulo) => el('button', { onclick: () => { recebido.value = `${rotulo}, `; recebido.focus(); } }, rotulo);
  const blocoEntregue = el('div', el('div.campo', el('label', 'Recebido por'), recebido,
      el('div.filtros', { style: 'margin-top:8px' },
        jaReceberam.map((n) => el('button', { onclick: () => { recebido.value = n; } }, n)),
        varias ? null : el('button', { onclick: () => { recebido.value = lista[0].nome; } }, 'O próprio destinatário'),
        ['Recepção', 'Secretária', 'Portaria'].map(papel))),
    varias ? null : el('div', { style: 'margin:-4px 0 10px' }, botaoOutro), varias ? null : campoOutro,
    el('div.campo', el('label', varias ? 'Assinatura de quem recebeu (vale para todas)' : 'Assinatura de quem recebeu'), assinatura.no),
    el('div.campo', el('button', { onclick: () => entradaFoto.click() }, varias ? 'Tirar foto (opcional, vale para todas)' : 'Tirar foto (opcional)'), entradaFoto, previa));
  const dica = el('p.suave.pequeno', { style: 'margin-bottom:12px' });
  const volta = varias ? 'As entregas voltam para a fila e entram numa próxima rota, no mesmo local.' : 'A entrega volta para a fila e entra numa próxima rota, no mesmo local.';
  const DICAS = {
    ausente: volta,
    local_fechado: volta,
    mudou_endereco: 'Este endereço fica marcado como antigo. Diga para onde mudou e a entrega segue para lá; sem isso, volta para a central definir.',
    nao_atende_mais: 'Use quando a pessoa se aposentou ou deixou de atender. Ela sai das próximas listas.',
    recusou: 'A entrega é encerrada sem sucesso.',
  };
  // De uma vez só vale o que acontece com a parada inteira. O que é de uma pessoa (mudou, não atende mais,
  // recusou) é registrado na entrega dela.
  const opcoes = Object.entries(DESFECHOS).filter(([v]) => !varias || ['entregue', 'ausente', 'local_fechado'].includes(v));
  const botoes = opcoes.map(([v, t]) => el('button' + (v === 'entregue' ? '.cheio' : ''), { 'aria-pressed': String(v === escolhido), onclick: () => escolher(v) }, t));
  function escolher(v) {
    escolhido = v;
    botoes.forEach((b, i) => b.setAttribute('aria-pressed', String(opcoes[i][0] === v)));
    blocoEntregue.hidden = v !== 'entregue';
    blocoMudou.hidden = v !== 'mudou_endereco';
    if (v === 'mudou_endereco' && !sugestoes.children.length) { buscarDestinos(); mostrarEfeito(); }
    dica.textContent = DICAS[v] ?? '';
    dica.hidden = v === 'entregue';
  }
  const confirmar = el('button.principal.botao-grande', { onclick: () => agir(confirmar, async () => {
    const ids = lista.filter((e) => marcadas.has(e.id)).map((e) => e.id);
    if (!ids.length) throw new Error('Marque pelo menos uma entrega.');
    if (escolhido === 'entregue' && !recebido.value.replace(/[\s,]/g, '')) { recebido.focus(); throw new Error('Informe quem recebeu.'); }
    if (escolhido === 'mudou_endereco' && !novoLugar.value.trim() && !confirm('Registrar sem dizer para onde mudou? A central vai ter de descobrir o novo endereço.')) { novoLugar.focus(); return; }
    const observacao = [
      escolhido === 'mudou_endereco' && novoLugar.value.trim() ? `Novo endereço: ${novoLugar.value.trim()}` : null,
      escolhido === 'entregue' && !campoOutro.hidden && outroLugar.value.trim() ? `Entregue em: ${outroLugar.value.trim()}` : null,
      obs.value.trim() || null].filter(Boolean).join(' · ');
    const mudou = escolhido === 'mudou_endereco' && novoLugar.value.trim() ? { novo_local_id: destino?.id ?? null, novo_local: destino ? '' : novoLugar.value.trim(), incluir } : {};
    const corpo = { desfecho: escolhido, recebido_por: recebido.value.trim().replace(/[\s,]+$/, ''), observacao, foto: escolhido === 'entregue' ? foto : '', assinatura: escolhido === 'entregue' ? assinatura.valor() : '', ...mudou, ...posicaoAgora() };
    const uma = ids.length === 1 ? lista.find((e) => e.id === ids[0]) : null;
    let aviso = null;
    try {
      const r = uma ? await api(`/api/e/${codigo}/entregas/${uma.id}/desfecho`, { metodo: 'POST', corpo })
        : await api(`/api/e/${codigo}/desfechos`, { metodo: 'POST', corpo: { ...corpo, entrega_ids: ids } });
      if (r.reordenando) recarregarEmBreve();
      if (r.mudanca) aviso = ({ parada: `Passou para a parada ${r.mudanca.local}.`, outra_rota: `Passou para a ${r.mudanca.rota_nome}, em ${r.mudanca.local}.`,
        nova_parada: `${r.mudanca.local} entrou nesta rota.`, fila: `Fica para a próxima rota, em ${r.mudanca.local ?? 'endereço novo'}.` })[r.mudanca.destino] ?? null;
    } catch (erro) {
      if (!erro.semConexao) throw erro;
      // sem sinal: guarda no celular e segue a rota; vai sozinho quando o sinal voltar
      const item = uma ? { id: uma.id, nome: uma.nome, corpo } : { id: `lote-${Date.now()}`, ids, nome: `${ids.length} entregas em ${parada.nome}`, corpo };
      if (!gravarFila([...lerFila().filter((i) => i.id !== item.id), item])) throw new Error('Sem sinal e sem espaço no celular para guardar. Tente de novo quando o sinal voltar.');
      fecharFolha();
      recado('Sem sinal: guardado no celular. Envio assim que voltar.');
      aplicarFila();
      return desenhar();
    }
    fecharFolha();
    recado(aviso ?? (uma ? 'Registrado.' : `${ids.length} entregas registradas.`));
    await carregar();
  }) });
  const resumoNomes = el('span');
  const contar = () => {
    confirmar.textContent = varias ? `Registrar ${plural(marcadas.size, 'entrega', 'entregas')}` : 'Confirmar';
    resumoNomes.textContent = marcadas.size === lista.length ? `Todas as ${lista.length} entregas desta parada` : `${marcadas.size} de ${lista.length} entregas desta parada`;
  };
  // a lista de nomes fica recolhida: o comum é registrar todas; abre-se para tirar quem ficou de fora
  const nomes = varias ? el('details.nomes', el('summary', resumoNomes, el('span.suave.pequeno', ' · tirar alguém')),
    el('div.lista', lista.map((e) => {
      const c = el('input', { type: 'checkbox', checked: true, onchange: () => { if (c.checked) marcadas.add(e.id); else marcadas.delete(e.id); contar(); } });
      return el('label.item', c, el('div.corpo', el('div.titulo', e.nome), e.complemento ? el('div.sub', e.complemento) : null));
    }))) : null;
  contar();

  folhaRaiz.replaceChildren(el('div.fundo-gaveta', { onclick: fecharFolha }),
    el('div.folha', { role: 'dialog', 'aria-label': varias ? 'Registrar entregas da parada' : 'Registrar entrega' },
      el('div.entre', { style: 'margin-bottom:4px' }, el('h2', varias ? parada.nome : lista[0].nome), el('button.liso', { onclick: fecharFolha }, 'Fechar')),
      varias ? nomes : el('p.suave.pequeno', { style: 'margin-bottom:14px' }, [parada.nome, lista[0].complemento].filter(Boolean).join(' · ')),
      el('div.opcoes', { style: 'margin-bottom:14px' }, botoes),
      blocoEntregue, dica, blocoMudou, el('div.campo', obs), el('div.folha-rodape', confirmar)));
  escolher('entregue');
}

await carregar();
// quem já tinha ligado a localização nesta rota não precisa ligar de novo ao reabrir a página
if (localStorage.getItem(CHAVE_LOC) && rota?.estado === 'liberada' && rota.paradas.some((p) => p.entregas.some((e) => e.estado === 'em_rota'))) ligarLocalizacao();
enviarFila();
// ao voltar para a página: recarrega (o painel pode ter mudado a rota), manda a fila e segura a tela de novo
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (vigia != null) segurarTela();
  enviarFila();
  if (!folhaRaiz.children.length) carregar();
});
