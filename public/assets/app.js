// Aplicativo do entregador: a tela inicial dele. Abre pelo link próprio (/m/<código>), sem senha, pode ser
// instalado no celular e mostra as rotas que estão com ele. Tocar numa rota abre a página da rota.
import { api, el, dataBR, plural, horaMin, icone } from '/assets/comum.js';

const codigo = location.pathname.split('/m/')[1];
const tela = document.getElementById('tela');
const CHAVE = `despacho.app.${codigo}`;
// lembra neste aparelho qual é o aplicativo do entregador: no APK, que sempre abre na tela de entrada, ela oferece voltar aqui
try { localStorage.setItem('despacho.meu-app', codigo); } catch { /* sem espaço */ }
let dados;

document.getElementById('manifesto').href = `/m/${codigo}/manifesto.webmanifest`;
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { /* sem service worker: só não abre sem sinal */ });

// ── instalar ────────────────────────────────────────────────────────────────
// No Android o navegador oferece a instalação e a página mostra o botão. No iPhone não existe esse convite: a
// instalação é pelo menu Compartilhar, então a página explica o caminho.
const instalado = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const iphone = /iphone|ipad|ipod/i.test(navigator.userAgent);
let convite = null;
const caixaInstalar = el('div');
function desenharInstalar() {
  if (instalado) return caixaInstalar.replaceChildren();
  if (convite) return caixaInstalar.replaceChildren(el('div.cartao.pilha', el('div', el('h3', 'Instalar no celular'), el('p.suave.pequeno', { style: 'margin-top:4px' }, 'O Despacho fica na tela inicial e abre direto nas suas rotas.')),
    el('button.principal', { onclick: async () => { convite.prompt(); await convite.userChoice; convite = null; desenharInstalar(); } }, icone('celular'), 'Instalar aplicativo')));
  if (iphone) return caixaInstalar.replaceChildren(el('div.cartao.pilha', el('h3', 'Instalar no iPhone'),
    el('p.suave.pequeno', 'No Safari, toque em Compartilhar (o quadrado com a seta para cima) e depois em "Adicionar à Tela de Início".')));
  caixaInstalar.replaceChildren(el('p.suave.pequeno', { style: 'text-align:center' }, 'Para instalar: no menu do navegador, "Instalar aplicativo" ou "Adicionar à tela inicial".'));
}
addEventListener('beforeinstallprompt', (ev) => { ev.preventDefault(); convite = ev; desenharInstalar(); });
addEventListener('appinstalled', () => { convite = null; caixaInstalar.replaceChildren(); });

// ── rotas ───────────────────────────────────────────────────────────────────
const hoje = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const quando = (dia) => (String(dia).slice(0, 10) === hoje() ? 'Hoje' : dataBR(dia));

async function carregar() {
  let semSinal = false;
  try {
    dados = await api(`/api/m/${codigo}`);
    try { localStorage.setItem(CHAVE, JSON.stringify(dados)); } catch { /* sem espaço: segue sem cópia */ }
  } catch (e) {
    semSinal = !!e.semConexao;
    if (!dados && semSinal) { try { dados = JSON.parse(localStorage.getItem(CHAVE)); } catch { /* sem cópia */ } }
    if (!dados) return tela.replaceChildren(el('div.cartao.pilha', el('h2', 'Não foi possível abrir'), el('p.suave', e.message), el('div', el('button', { onclick: carregar }, 'Tentar de novo'))));
  }
  document.getElementById('remetente').textContent = dados.remetente;
  const abertas = dados.rotas.filter((r) => r.estado === 'liberada'), feitas = dados.rotas.filter((r) => r.estado !== 'liberada');
  const primeiroNome = (dados.entregador ?? '').trim().split(/\s+/)[0];
  tela.replaceChildren(el('div.pilha',
    el('div', { style: 'margin:6px 2px 2px' }, el('h1', primeiroNome ? `Olá, ${primeiroNome}` : 'Suas rotas'),
      el('p.suave', { style: 'margin-top:2px' }, abertas.length ? `${plural(abertas.length, 'rota liberada', 'rotas liberadas')} para você.` : 'Nenhuma rota liberada para você agora.')),
    semSinal ? el('p.aviso', 'Sem sinal: mostrando o que estava na tela da última vez.') : null,
    abertas.map((r) => el('a.rota-card.ativa', { href: `/e/g.${codigo}.${r.id}` },
      el('div.entre', el('span.rotulo', `${quando(r.dia)} · saída às ${horaMin(r.saida_min)}`), el('span.etiqueta.marca', 'Na rua')),
      el('div', el('h2', r.nome), el('p.suave', { style: 'margin-top:2px' }, [r.operacao, plural(r.paradas, 'parada', 'paradas')].join(' · '))),
      el('div', el('div.entre', { style: 'margin-bottom:6px' }, el('span.pequeno', `${r.entregas - r.faltam} de ${r.entregas} entregas registradas`), el('span.pequeno.suave', r.faltam ? `faltam ${r.faltam}` : '')),
        el('div.barra', el('i', { style: `width:${r.entregas ? (100 * (r.entregas - r.faltam)) / r.entregas : 0}%` }))),
      el('span.botao.principal.botao-grande', icone('navegar'), r.faltam === r.entregas ? 'Começar rota' : 'Continuar rota'))),
    !abertas.length ? el('div.cartao.pilha', { style: 'text-align:center;padding:32px 20px' },
      el('p.suave', 'Quando a central liberar uma rota para você, ela aparece aqui.'),
      el('div', el('button', { onclick: (ev) => { ev.currentTarget.disabled = true; carregar(); } }, icone('atualizar'), 'Atualizar'))) : null,
    feitas.length ? el('p.rotulo', { style: 'margin-top:10px' }, 'Concluídas') : null,
    feitas.map((r) => el('a.rota-card', { href: `/e/g.${codigo}.${r.id}` },
      el('div.entre', el('div', el('h3', r.nome), el('p.suave.pequeno', [quando(r.dia), r.operacao, plural(r.entregas, 'entrega', 'entregas')].join(' · '))), el('span.etiqueta.ok', 'Concluída')))),
    caixaInstalar));
}

desenharInstalar();
await carregar();
// a lista se atualiza sozinha: é assim que a rota nova aparece sem ninguém mandar link
setInterval(() => { if (!document.hidden) carregar(); }, 30_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) carregar(); });
