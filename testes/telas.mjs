// Confere as telas no Edge sem janela (protocolo DevTools): monta uma conta de demonstração com dados fictícios,
// percorre painel, página do entregador e folha de impressão, salva as capturas e acusa erro de console.
// Uso: node testes/telas.mjs [pasta das capturas]     (Postgres local ligado; não precisa do servidor no ar)
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { URL_DONO, encerrarBanco } from '../src/banco.js';
import { hashSenha } from '../src/seguranca.js';
import { servidor } from '../src/servidor.js';

const SAIDA = path.resolve(process.argv[2] || 'testes/capturas');
fs.mkdirSync(SAIDA, { recursive: true });
const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORTA_CDP = 9344;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const CONTA = `demo-${Date.now().toString(36)}`, SENHA = 'demonstracao-telas';

// ── busca de endereços de mentira ───────────────────────────────────────────
// Acha a porta de um endereço, só a rua de outro e nada do terceiro, em volta da sede da demonstração.
const busca = http.createServer((req, res) => {
  const q = new URL(req.url, 'http://x').searchParams.get('q') ?? '';
  const achado = q.startsWith('Rua das Palmeiras, 80') ? [{ lat: '-23.5730', lon: '-46.6410', category: 'place', address: { house_number: '80' } }]
    : q.startsWith('Alameda Santos') && !/\d/.test(q) ? [{ lat: '-23.5655', lon: '-46.6520', category: 'highway', addresstype: 'road', address: { road: 'Alameda Santos' } }] : [];
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(achado));
});
await new Promise((ok) => busca.listen(0, ok));
process.env.DESPACHO_GEOCODER = `http://127.0.0.1:${busca.address().port}`;
process.env.DESPACHO_GEOCODER_INTERVALO_MS = '700'; // devagar o bastante para a barra de andamento aparecer na captura

// ── conta de demonstração ───────────────────────────────────────────────────
const dono = new pg.Client({ connectionString: URL_DONO });
await dono.connect();
await dono.query('INSERT INTO despacho.contas (slug, nome, senha_hash, desenvolvedor) VALUES ($1, $2, $3, true)', [CONTA, 'Clínica Exemplo', hashSenha(SENHA)]);
await new Promise((ok) => servidor.listen(0, ok));
const B = `http://127.0.0.1:${servidor.address().port}`;
let cookie;
async function chamar(caminho, metodo = 'GET', corpo) {
  const r = await fetch(B + caminho, { method: metodo, headers: { ...(corpo ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
  if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
  const d = await r.json();
  if (!r.ok) throw new Error(`${metodo} ${caminho}: ${d.erro}`);
  return d;
}
await chamar('/api/entrar', 'POST', { conta: CONTA, senha: SENHA });
const op = await chamar('/api/operacoes', 'POST', { nome: 'Brindes de fim de ano' });
const nomes = ['Ana Beatriz Lima', 'Bruno Carvalho', 'Carla Menezes', 'Diego Farias', 'Elaine Souto', 'Fábio Nóbrega', 'Gisele Andrade', 'Heitor Pessoa', 'Isabela Rocha', 'João Vicente', 'Karina Leal', 'Lucas Tavares', 'Marina Queiroz', 'Nelson Brito'];
const destinos = ['Edifício Central :: 3º andar', 'Edifício Central :: Sala 501', 'Edifício Central', 'Clínica do Parque', 'Clínica do Parque :: Recepção', 'Hospital do Norte :: Ala B', 'Hospital do Norte', 'Centro Médico Sul | Edifício Central', 'Centro Médico Sul :: Sala 12', 'Rua das Acácias, 120', '', '', 'Clínica do Parque', 'Hospital do Norte'];
await chamar(`/api/operacoes/${op.id}/importar`, 'POST', { csv: ['nome;documento;local;posicao;pontos;origem', ...nomes.map((n, i) => `${n};${1000 + i}/XX;${destinos[i]};${i + 1};${900 - i * 40};${i < 10 ? 'Mantido da lista anterior' : 'Novo'}`)].join('\n') });
let locais = await chamar(`/api/operacoes/${op.id}/locais`);
const pontos = { 'Edifício Central': [-23.5505, -46.6333], 'Clínica do Parque': [-23.5875, -46.6576], 'Hospital do Norte': [-23.5015, -46.6245], 'Centro Médico Sul': [-23.6245, -46.6992] };
for (const l of locais) if (pontos[l.nome]) await chamar(`/api/locais/${l.id}`, 'PATCH', { lat: pontos[l.nome][0], lng: pontos[l.nome][1], endereco: 'Endereço de exemplo, 100', cidade: 'São Paulo' });
await chamar('/api/locais', 'POST', { nome: 'Sede', lat: -23.5617, lng: -46.6559, partida: true, cidade: 'São Paulo' });
// horário de recebimento: um local que fecha no almoço e outro que só recebe de manhã
await chamar(`/api/locais/${locais.find((l) => l.nome === 'Edifício Central').id}`, 'PATCH', { horarios: [[480, 720], [840, 1080]] });
await chamar(`/api/locais/${locais.find((l) => l.nome === 'Hospital do Norte').id}`, 'PATCH', { horarios: [[420, 540]] });
for (const l of locais.filter((x) => ['Edifício Central', 'Clínica do Parque', 'Hospital do Norte', 'Centro Médico Sul'].includes(x.nome))) await chamar(`/api/locais/${l.id}/confirmar`, 'POST', { operacao_id: op.id });
const entregador = await chamar('/api/entregadores', 'POST', { nome: 'Rafael' });
locais = await chamar(`/api/operacoes/${op.id}/locais`);
// rota de hoje (no fuso da operação), com saída marcada para duas horas atrás: aparece como atrasada no painel
const agora = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
const rota = await chamar(`/api/operacoes/${op.id}/rotas`, 'POST', { dia: `${agora.year}-${agora.month}-${agora.day}`, saida_min: Math.max(0, Number(agora.hour) * 60 + Number(agora.minute) - 120), entregador_id: entregador.id, local_ids: locais.filter((l) => l.prontas > 0).map((l) => l.id) });
const { link } = await chamar(`/api/rotas/${rota.id}/link`, 'POST');
const codigo = link.split('/e/')[1];
const vista = await chamar(`/api/e/${codigo}`);
const [e1, e2] = vista.paradas[0].entregas;
await chamar(`/api/e/${codigo}/entregas/${e1.id}/desfecho`, 'POST', { desfecho: 'entregue', recebido_por: 'Recepção, Cláudia' });
if (e2) await chamar(`/api/e/${codigo}/entregas/${e2.id}/desfecho`, 'POST', { desfecho: 'ausente', observacao: 'Volta na quinta' });

// ── navegador ───────────────────────────────────────────────────────────────
const perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'despacho-edge-'));
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${PORTA_CDP}`, `--user-data-dir=${perfil}`, 'about:blank'], { stdio: 'ignore' });
let alvo;
for (let i = 0; i < 60 && !alvo; i++) {
  await espera(250);
  try { alvo = (await (await fetch(`http://127.0.0.1:${PORTA_CDP}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* subindo */ }
}
if (!alvo) throw new Error('O Edge não respondeu.');
const ws = new WebSocket(alvo.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let seq = 0;
const pend = new Map(), erros = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  if (m.method === 'Page.javascriptDialogOpening') cmd('Page.handleJavaScriptDialog', { accept: true }); // confirmações: aceita
  if (m.method === 'Runtime.exceptionThrown') erros.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') erros.push('console.error: ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
  // fora da conta: mapa que não carregou e a falha de rede que o próprio teste provoca no passo "sem sinal"
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/tile\.openstreetmap/.test(m.params.entry.url ?? '') && !/ERR_INTERNET_DISCONNECTED/.test(m.params.entry.text)) erros.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`);
});
const cmd = (method, params = {}) => new Promise((r) => { const id = ++seq; pend.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const js = async (expr) => {
  const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) erros.push('JS do teste: ' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
  return r.result?.result?.value;
};
/** Espera a condição valer (até 8 s). */
async function ate(expr, oQue) {
  for (let i = 0; i < 40; i++) { if (await js(`!!(${expr})`)) return; await espera(200); }
  erros.push(`não apareceu: ${oQue ?? expr}`);
}
const foto = async (nome) => { await espera(700); const r = await cmd('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SAIDA, `${nome}.png`), Buffer.from(r.result.data, 'base64')); console.log('captura', nome); };
const tela = (w, h, mobile = false) => cmd('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile });
const ir = async (url) => { await cmd('Page.navigate', { url: B + url }); await espera(900); };
const clicarTexto = (seletor, texto) => js(`[...document.querySelectorAll(${JSON.stringify(seletor)})].find((b) => b.textContent.trim().startsWith(${JSON.stringify(texto)}))?.click()`);
const clicarExato = (seletor, texto) => js(`[...document.querySelectorAll(${JSON.stringify(seletor)})].find((b) => b.textContent.trim() === ${JSON.stringify(texto)})?.click()`);
await cmd('Runtime.enable'); await cmd('Log.enable'); await cmd('Page.enable'); await cmd('Page.bringToFront');
await cmd('Emulation.setFocusEmulationEnabled', { enabled: true });

try {
  await tela(1280, 860);
  await ir('/');
  await ate("document.querySelector('.abertura')", 'página de apresentação');
  await foto('00-landing');
  await tela(390, 800, true);
  await ir('/');
  await ate("document.querySelector('.abertura')", 'página de apresentação no celular');
  await foto('00b-landing-celular');
  await tela(1280, 860);
  await ir('/entrar');
  await ate("document.querySelector('#senha')", 'tela de entrada');
  await foto('01-entrar');
  await js(`document.querySelector('#conta').value = ${JSON.stringify(CONTA)}; document.querySelector('#senha').value = ${JSON.stringify(SENHA)}; document.querySelector('#botao').click()`);
  await ate("document.querySelector('.passo')", 'início com os passos');
  await foto('02-inicio');
  // conta de desenvolvedor: gaveta de contas, criar uma e ver a senha (a conta criada sai na limpeza do fim)
  await js("document.querySelector('#menu-conta').click()");
  await ate("document.querySelector('.gaveta h2')?.textContent === 'Configurações'", 'configurações pelo nome da conta');
  await clicarExato('.gaveta button', 'Gerenciar contas');
  await ate("document.querySelector('.gaveta h2')?.textContent === 'Contas'", 'gaveta de contas');
  await js("const i = [...document.querySelectorAll('.gaveta input')]; i[0].value = 'Clínica Teste Telas'; i[0].dispatchEvent(new Event('input')); [...document.querySelectorAll('.gaveta button')].find((b) => b.textContent === 'Criar conta').click()");
  await ate("document.body.textContent.includes('Conta criada')", 'senha da conta criada');
  await foto('02b-contas');
  await js("document.querySelector('#gaveta-raiz .fundo-gaveta')?.click()");

  await clicarTexto('#abas button', 'Entregas');
  await ate("document.querySelectorAll('.lista .item').length >= 10", 'lista de entregas');
  await foto('03-entregas');
  await js("document.querySelector('.lista .item').click()");
  await ate("document.querySelector('.gaveta h2')", 'gaveta da entrega');
  await foto('04-entrega');
  // endereço favorito: atalho de um toque na entrega sem local
  {
    const favorito = locais.find((l) => l.lat != null && !l.partida);
    await chamar(`/api/locais/${favorito.id}`, 'PATCH', { favorito: true });
    const semLocal = (await chamar(`/api/operacoes/${op.id}/entregas?pendencia=sem_local`))[0];
    await js("document.querySelector('#gaveta-raiz .fundo-gaveta, #gaveta-raiz .fechar')?.click()");
    await clicarTexto('#abas button', 'Locais');
    await clicarTexto('#abas button', 'Entregas');
    await ate("document.querySelectorAll('.lista .item').length >= 10", 'lista de entregas de novo');
    await js(`[...document.querySelectorAll('.lista .item')].find((b) => b.textContent.includes(${JSON.stringify(semLocal.nome)})).click()`);
    await ate("[...document.querySelectorAll('.gaveta .filtros button')].some((b) => b.textContent.startsWith('★'))", 'atalho de favoritos na entrega sem local');
    await foto('04b-entrega-favoritos');
    // busca única do local: os cadastrados aparecem na hora; o endereço vem do mapa, com o pino para conferir
    const digitar = (t) => js(`(() => { const i = document.querySelector('.gaveta input[type=search]'); i.value = ${JSON.stringify(t)}; i.dispatchEvent(new Event('input')); })()`);
    await digitar('edif');
    await ate("document.body.textContent.includes('Já cadastrados')", 'locais cadastrados na busca');
    await foto('04c-entrega-busca-cadastrados');
    await digitar('Rua das Palmeiras, 80');
    await ate("[...document.querySelectorAll('.busca-local-resultados .etiqueta')].some((x) => x.textContent === 'Na porta')", 'endereço achado no mapa');
    await foto('04d-entrega-busca-mapa');
    await js("[...document.querySelectorAll('.busca-local-resultados .item')].find((b) => b.textContent.includes('Na porta')).click()");
    await ate("document.querySelector('.escolha-local .leaflet-marker-icon')", 'pino do endereço escolhido');
    await foto('04e-entrega-escolhido');
    await clicarExato('.gaveta button', 'Salvar');
    await ate("document.querySelector('.local-atual .etiqueta.ok')", 'local salvo com ponto');
    await foto('04f-entrega-salva');
  }
  await js("document.querySelector('.fundo-gaveta').click()");

  await clicarTexto('#abas button', 'Locais');
  await ate("document.querySelectorAll('.lista .item').length >= 4", 'lista de locais');
  await foto('05-locais');
  await clicarTexto('.lista .item', 'Edifício Central');
  await ate("document.querySelector('.gaveta .leaflet-container')", 'mapa do local');
  await espera(1500);
  await foto('06-local');
  await js("document.querySelector('.fundo-gaveta').click()");

  await clicarTexto('#abas button', 'Rotas');
  await ate("document.querySelector('.lista .item')", 'lista de rotas');
  await foto('07-rotas');
  await clicarTexto('button', 'Montar rotas');
  await ate("document.querySelector('.gaveta input[type=number]')", 'gaveta de montar rotas');
  await foto('07b-montar-rotas');
  await js("document.querySelector('.fundo-gaveta').click()");
  await clicarTexto('button', 'Rota manual');
  await ate("document.querySelector('.gaveta input[type=date]')", 'gaveta da nova rota');
  await js("document.querySelector('.gaveta input[type=checkbox]').click()");
  await foto('08-nova-rota');
  await js("document.querySelector('.fundo-gaveta').click()");
  await js("document.querySelector('.lista .item').click()");
  await ate("document.querySelector('.parada')", 'detalhe da rota');
  await espera(1500);
  await foto('09-rota');
  // saída avulsa: a gaveta de trocar o ponto de partida, em "outro ponto"
  await clicarExato('.coluna button', 'Trocar');
  await ate("document.querySelector('.gaveta select[aria-label=\"De onde sai\"]')", 'gaveta do ponto de partida');
  await js("const s = document.querySelector('.gaveta select[aria-label=\"De onde sai\"]'); s.value = 'outro'; s.dispatchEvent(new Event('change'))");
  await ate("document.querySelector('.gaveta .mapa.leaflet-container')", 'mapa da partida avulsa');
  await js("document.querySelector('.gaveta input[placeholder^=\"Buscar\"]').value = '-23.5600, -46.6600'; [...document.querySelectorAll('.gaveta button')].find((b) => b.textContent === 'Buscar').click()");
  await foto('09b-partida-avulsa');
  await clicarExato('.gaveta button', 'Fechar');
  await js("document.querySelector('.coluna').scrollTo(0, 620)");
  await foto('10-rota-paradas');

  await ir(`/rotas/${rota.id}/imprimir`);
  await ate("document.querySelectorAll('#corpo tr').length > 3", 'folha de impressão');
  await foto('11-imprimir');

  await tela(390, 800, true);
  await ir(`/e/${codigo}`);
  await ate("document.querySelector('.parada')", 'paradas do entregador');
  await foto('12-entregador');
  await clicarTexto('.parada button', 'Registrar');
  await ate("document.querySelector('.folha')", 'folha de registro');
  // atalho de quem recebeu: um toque escreve o papel e deixa o nome para completar
  await clicarExato('.folha .filtros button', 'Recepção');
  if ((await js("document.querySelector('.folha input[placeholder^=Nome]').value")) !== 'Recepção, ') erros.push('o atalho "Recepção" não preencheu quem recebeu');
  await foto('13-entregador-registrar');
  // assinatura com o dedo: risca um traço no quadro e confere que vira imagem
  await js(`(() => {
    const t = document.querySelector('.folha canvas.assinatura'); t.scrollIntoView({ block: 'center' });
    const r = t.getBoundingClientRect(), ev = (tipo, x, y) => t.dispatchEvent(new PointerEvent(tipo, { pointerId: 1, bubbles: true, clientX: r.left + x * r.width, clientY: r.top + y * r.height }));
    ev('pointerdown', .12, .62); for (let i = 1; i <= 24; i++) ev('pointermove', .12 + i * .03, .62 - Math.sin(i / 3) * .25); ev('pointerup', .84, .5);
  })()`);
  if ((await js("document.querySelector('.folha .dica-assinatura').hidden")) !== true) erros.push('o quadro de assinatura não registrou o traço');
  await foto('13b-entregador-assinatura');
  await clicarTexto('.opcoes button', 'Mudou de endereço');
  await js("document.querySelector('.folha input[placeholder^=\"Ex.: agora\"]').value = 'Clínica Nova, Rua A, 10'");
  await foto('14-entregador-mudou');
  await js("document.querySelector('.folha .botao-grande').click()");
  await ate("!document.querySelector('.folha')", 'folha fechar depois de registrar');
  if (!(await chamar(`/api/operacoes/${op.id}/entregas?pendencia=sem_local`)).some((x) => x.desfecho === 'mudou_endereco' && x.observacao.includes('Novo endereço: Clínica Nova'))) erros.push('o novo endereço anotado pelo entregador não chegou ao painel');
  await foto('15-entregador-depois');

  // ── parada com vários destinatários: um registro para todos ──
  await clicarTexto('.acao-fixa button', 'Registrar todas');
  await ate("document.querySelector('.folha details.nomes')", 'folha de registro da parada inteira');
  await foto('24-entregador-todas');
  await js("document.querySelector('.folha details.nomes').open = true; document.querySelector('.folha details.nomes input[type=checkbox]').click()");
  await ate("document.querySelector('.folha .botao-grande').textContent.includes('Registrar 2 entregas')", 'contagem depois de tirar um nome');
  await foto('25-entregador-todas-nomes');
  await js("document.querySelector('#folha-raiz .fundo-gaveta').click()");

  // ── ao vivo: localização do entregador ──
  await cmd('Browser.grantPermissions', { permissions: ['geolocation'], origin: B });
  await cmd('Emulation.setGeolocationOverride', { latitude: -23.5712, longitude: -46.6481, accuracy: 9 });
  await js("document.querySelector('.loc .chave').click()");
  await ate("document.body.textContent.includes('Localização ligada')", 'localização ligada no celular');
  await foto('17-entregador-localizacao');
  for (let i = 0; i < 30 && !(await chamar(`/api/rotas/${rota.id}`)).posicao; i++) await espera(200);
  const comPosicao = await chamar(`/api/rotas/${rota.id}`);
  if (!comPosicao.posicao) erros.push('a posição do entregador não chegou ao servidor');

  // ── sem sinal: o registro fica guardado e vai quando o sinal volta ──
  await cmd('Network.enable');
  await cmd('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await clicarExato('.parada.proxima button', 'Registrar');
  await ate("document.querySelector('.folha')", 'folha de registro sem sinal');
  await clicarTexto('.opcoes button', 'Ausente');
  await js("document.querySelector('.folha .botao-grande').click()");
  await ate("document.body.textContent.includes('esperando sinal para enviar')", 'aviso de registro guardado sem sinal');
  await foto('18-entregador-sem-sinal');
  await cmd('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await js("window.dispatchEvent(new Event('online'))");
  await ate("!document.body.textContent.includes('esperando sinal para enviar')", 'fila enviada quando o sinal voltou');

  // ── as que sobraram na parada, de uma vez, sem sinal: ficam guardadas juntas e vão quando o sinal volta ──
  await cmd('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await clicarTexto('.acao-fixa button', 'Registrar todas');
  await ate("document.querySelector('.folha details.nomes')", 'folha da parada inteira sem sinal');
  await js("document.querySelector('.folha input[placeholder^=Nome]').value = 'Portaria, Sr. José'; document.querySelector('.folha .botao-grande').click()");
  await ate("document.body.textContent.includes('2 registros guardados')", 'os dois registros da parada guardados sem sinal');
  await cmd('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await js("window.dispatchEvent(new Event('online'))");
  await ate("!document.body.textContent.includes('esperando sinal para enviar')", 'registros da parada enviados quando o sinal voltou');
  await ate("document.querySelector('details.feitas')", 'paradas concluídas recolhidas');
  await foto('26-entregador-proxima');

  // ── deixar a parada da vez para depois: ela vai para o fim e a seguinte assume ──
  const daVez = await js("document.querySelector('.parada.proxima h2').textContent");
  await clicarExato('.parada.proxima button', 'Deixar para depois');
  await ate(`document.querySelector('.parada.proxima h2').textContent !== ${JSON.stringify(daVez)}`, 'outra parada assumir a vez depois de adiar');
  await ate("document.body.textContent.includes('Deixada para depois.')", 'marca de parada deixada para depois');
  await js("document.querySelector('.parada.compacta:last-of-type header').scrollIntoView({ block: 'center' })");
  await foto('27-entregador-adiada');
  await js('window.scrollTo(0, 0)');

  // ── aplicativo do entregador: o link fixo dele, com as rotas liberadas ──
  const { link: linkApp } = await chamar(`/api/entregadores/${entregador.id}/link`, 'POST', {});
  await cmd('Page.navigate', { url: linkApp }); await espera(900);
  await ate("document.querySelector('.rota-card.ativa')", 'rota liberada na tela inicial do aplicativo');
  await foto('28-aplicativo');
  await js("document.querySelector('.rota-card.ativa').click()");
  await ate("document.querySelector('.parada.proxima') && !document.querySelector('#volta').hidden", 'rota aberta pelo aplicativo, com a volta para a lista');
  await foto('29-aplicativo-rota');
  const manifestoApp = await (await fetch(`${linkApp}/manifesto.webmanifest`)).json();
  if (manifestoApp.start_url !== new URL(linkApp).pathname) erros.push('manifesto do aplicativo do entregador fora do esperado');
  const emLote = (await chamar(`/api/operacoes/${op.id}/entregas?estado=entregue`)).filter((e) => e.recebido_por === 'Portaria, Sr. José');
  if (emLote.length !== 2) erros.push(`registro em lote: esperava 2 entregues à portaria, vieram ${emLote.length}`);
  else if (!(await chamar(`/api/entregas/${emLote[0].id}`)).eventos[0].detalhe.posicao) erros.push('o registro em lote não levou a posição do celular');

  // ── painel acompanhando: entregador no mapa da rota e no mapa geral ──
  await tela(1280, 1000);
  await ir('/');
  await ate("document.querySelector('.passo')", 'início de novo');
  await clicarTexto('#abas button', 'Rotas');
  await ate("document.querySelector('.mapa.grande .pino.entregador')", 'entregador no mapa geral das rotas');
  await ate("document.body.classList.contains('ao-vivo')", 'painel ligado ao vivo');
  await foto('19-rotas-ao-vivo');
  await js("document.querySelector('.lista .item').click()");
  await ate("document.querySelector('.mapa.alto .pino.entregador')", 'entregador no mapa da rota');
  // posição nova: o pino anda sem recarregar a tela
  const antes = await js("document.querySelector('.mapa.alto .pino.entregador').closest('.leaflet-marker-icon').style.transform");
  await fetch(`${B}/api/e/${codigo}/posicao`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lat: -23.556, lng: -46.64, precisao: 8 }) });
  await ate(`document.querySelector('.mapa.alto .pino.entregador').closest('.leaflet-marker-icon').style.transform !== ${JSON.stringify(antes)}`, 'pino do entregador andar com a posição nova');
  await foto('20-rota-ao-vivo');

  // ── link do entregador: fica numa gaveta e continua lá depois dos avisos ao vivo ──
  await clicarExato('.acoes button', 'Link do entregador');
  await ate("document.querySelector('.gaveta input[readonly]')?.value.includes('/m/')", 'link do aplicativo na gaveta do entregador');
  await clicarExato('.gaveta button', 'Gerar link só desta rota');
  await ate("[...document.querySelectorAll('.gaveta input[readonly]')].some((i) => i.value.includes('/e/'))", 'link avulso da rota na gaveta');
  await espera(1500); // tempo de sobra para o aviso ao vivo redesenhar a tela de trás
  if (!(await js("[...document.querySelectorAll('.gaveta input[readonly]')].length === 2"))) erros.push('os links do entregador sumiram da gaveta');
  await foto('30-link-entregador');
  await js("document.querySelector('.fundo-gaveta').click()");

  // ── entregadores, resultados e link de acompanhamento ──
  await js("[...document.querySelectorAll('button')].find((b) => b.textContent.includes('← Rotas')).click()");
  await ate("[...document.querySelectorAll('button')].some((b) => b.textContent === 'Entregadores')", 'botão de entregadores');
  await clicarTexto('button', 'Entregadores');
  await ate("document.querySelector('.gaveta .lista .item')", 'lista de entregadores');
  await foto('21-entregadores');
  await js("document.querySelector('.fundo-gaveta').click()");
  await clicarTexto('#abas button', 'Resultados');
  await ate("document.querySelector('.grade .numero')", 'tela de resultados');
  await foto('22-resultados');

  // ── lista de endereços: importar pela tela, ver a busca andar e as rotas saírem montadas ──
  const arquivoCsv = path.join(os.tmpdir(), `despacho-lista-${Date.now()}.csv`);
  fs.writeFileSync(arquivoCsv, ['nome;endereco;bairro;cidade;telefone', 'Paulo Teixeira;Rua das Palmeiras, 80;Vila Mariana;São Paulo;11 90000-0001',
    'Quitéria Lopes;Alameda Santos, 1500;;São Paulo;', 'Raul Bezerra;Travessa Inexistente, 3;;São Paulo;'].join('\n'));
  await clicarTexto('#abas button', 'Entregas');
  await ate("[...document.querySelectorAll('button')].some((b) => b.textContent === 'Importar lista')", 'botão de importar lista');
  await clicarExato('button', 'Importar lista');
  await ate("document.querySelector('.gaveta input[type=file]')", 'gaveta de importação');
  const raiz = await cmd('DOM.getDocument');
  const campoArquivo = await cmd('DOM.querySelector', { nodeId: raiz.result.root.nodeId, selector: '.gaveta input[type=file]' });
  await cmd('DOM.setFileInputFiles', { nodeId: campoArquivo.result.nodeId, files: [arquivoCsv] });
  await foto('31-importar');
  await clicarExato('.gaveta button', 'Importar');
  await ate("document.querySelector('.gaveta').textContent.includes('Procurando os endereços no mapa')", 'andamento da busca dos endereços');
  await foto('32-importar-procurando');
  await ate("document.querySelector('.gaveta').textContent.includes('2 de 3 endereços no mapa')", 'resumo da busca dos endereços');
  await ate("document.querySelector('.gaveta').textContent.includes('1 rota montada com')", 'rotas montadas depois da busca');
  if (!(await js("document.querySelector('.gaveta').textContent.includes('Travessa Inexistente, 3')"))) erros.push('o endereço não achado não foi mostrado');
  await foto('33-importar-pronto');
  await clicarExato('.gaveta button', 'Ver as rotas');
  await ate("document.querySelectorAll('.lista.cartoes .item').length === 2", 'a rota nova na lista de rotas');
  await foto('34-rotas-depois-da-lista');
  fs.rmSync(arquivoCsv, { force: true });
  const pendente = vista.paradas.flatMap((p) => p.entregas).find((e) => e.id !== e1.id && e.id !== e2?.id);
  const { link: linkAcomp } = await chamar(`/api/entregas/${pendente.id}/acompanhamento`, 'POST');
  await tela(390, 800, true);
  await cmd('Page.navigate', { url: linkAcomp }); await espera(900);
  await ate("document.querySelector('.passos')", 'página de acompanhamento');
  await ate("document.querySelector('.destaque-hora') || document.querySelector('h1')", 'situação da entrega no acompanhamento');
  await espera(1200);
  await foto('23-acompanhamento');
  // aplicativo instalável: manifesto da rota e service worker respondem
  const manifesto = await (await fetch(`${B}/e/${codigo}/manifesto.webmanifest`)).json();
  if (manifesto.start_url !== `/e/${codigo}` || manifesto.icons.length !== 2) erros.push('manifesto do aplicativo fora do esperado');
  for (const arq of ['/sw.js', '/manifesto.webmanifest', '/assets/icone-192.png', '/assets/icone-512.png']) if (!(await fetch(B + arq)).ok) erros.push(`não respondeu: ${arq}`);

  await tela(390, 800, true);
  await ir('/');
  await ate("document.querySelector('.passo')", 'início no celular');
  await foto('16-inicio-celular');
  // celular em tema escuro, com o escurecimento automático do Chrome: o sistema continua branco
  await cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await cmd('Emulation.setAutoDarkModeOverride', { enabled: true });
  await ir('/');
  await ate("document.querySelector('.passo')", 'início no celular em tema escuro');
  await foto('38-celular-tema-escuro');
  await cmd('Emulation.setAutoDarkModeOverride', {});
  await cmd('Emulation.setEmulatedMedia', { features: [] });

  // configurações: trocar a própria senha
  await js("document.querySelector('#menu-conta').click()");
  await ate("document.querySelector('.gaveta h2')?.textContent === 'Configurações'", 'gaveta de configurações');
  await foto('35-configuracoes');
  // usuários da conta: criar uma operadora e ver a senha provisória; depois o histórico de alterações
  await clicarExato('.gaveta button', 'Usuários da conta');
  await ate("document.querySelector('.gaveta h2')?.textContent === 'Usuários da conta'", 'gaveta de usuários');
  await js("const i = [...document.querySelectorAll('.gaveta input')]; i[0].value = 'Maria Luiza'; i[0].dispatchEvent(new Event('input'))");
  await clicarExato('.gaveta button', 'Criar usuário');
  await ate("document.querySelector('.gaveta .cartao h3')?.textContent.startsWith('Usuário criado')", 'senha da usuária nova');
  await foto('35b-usuarios');
  await clicarExato('.gaveta button', 'Fechar');
  await js("document.querySelector('#menu-conta').click()");
  await ate("document.querySelector('.gaveta h2')?.textContent === 'Configurações'", 'configurações de novo');
  await clicarExato('.gaveta button', 'Histórico de alterações');
  await ate("document.querySelector('.gaveta h2')?.textContent === 'Histórico de alterações'", 'histórico');
  await foto('35c-historico');
  await clicarExato('.gaveta button', 'Fechar');
  await ir('/instalar');
  await ate("document.querySelector('#passos').children.length", 'página de instalação');
  await foto('37-instalar');
  await ir('/');
  await ate("document.querySelector('#menu-conta')", 'painel de volta');

  // primeiro acesso com senha provisória: a entrada pede a senha nova e só então abre o painel
  await dono.query("INSERT INTO despacho.contas (slug, nome, senha_hash, senha_provisoria) VALUES ('provisoria-telas', 'Conta Nova', $1, true)", [hashSenha('provisoria-123')]);
  await js("fetch('/api/sair', { method: 'POST' })");
  await espera(300);
  await ir('/entrar');
  await ate("document.querySelector('#form')", 'tela de entrada');
  await js("document.querySelector('#conta').value = 'provisoria-telas'; document.querySelector('#senha').value = 'provisoria-123'; document.querySelector('#botao').click()");
  await ate("!document.querySelector('#form-nova').hidden", 'pedido da senha nova no primeiro acesso');
  await foto('36-primeiro-acesso');
  await js("document.querySelector('#nova').value = 'senha-da-pessoa'; document.querySelector('#repetir').value = 'senha-da-pessoa'; document.querySelector('#botao-nova').click()");
  await ate("document.querySelector('.topo')", 'painel depois de criar a senha');
  const conta = (await dono.query("SELECT senha_provisoria FROM despacho.contas WHERE slug = 'provisoria-telas'")).rows[0];
  if (conta.senha_provisoria) erros.push('a senha continuou provisória depois da troca');
} finally {
  ws.close();
  edge.kill();
  await dono.query("DELETE FROM despacho.contas WHERE slug = ANY($1)", [[CONTA, 'clinica-teste-telas', 'provisoria-telas']]);
  await dono.end();
  await new Promise((ok) => servidor.close(ok));
  await new Promise((ok) => busca.close(ok));
  await encerrarBanco();
  // o Edge pode segurar o perfil por um instante depois de fechar; a pasta é temporária, não vale falhar por ela
  await espera(500);
  try { fs.rmSync(perfil, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* fica para a limpeza do sistema */ }
}
console.log(erros.length ? `\nERROS (${erros.length}):\n- ${erros.join('\n- ')}` : '\nSem erro de console.');
process.exit(erros.length ? 1 : 0);
