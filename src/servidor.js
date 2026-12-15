// Servidor do Vapt (antigo Despacho): painel (sessão por senha da conta), página do entregador (link com código) e API de
// integração (chave da conta). Node puro, sem framework, no mesmo molde do Bistroo.
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { comConta, plataforma, conferirBanco, encerrarBanco } from './banco.js';
import { enviarEmail, emailValido, emailLigado } from './email.js';
import { migrar } from './migrar.js';
import { conferirSenha, criarSessao, lerSessao, novoCodigo, resumo, hashSenha, novaSenha, PASTA_ARQUIVOS } from './seguranca.js';
import { lerCsv, escreverCsv, chave } from './texto.js';
import * as R from './regras.js';
import { publicar, assinar } from './aovivo.js';
import { procurarPontos, andamento } from './pontos.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLICO = path.join(RAIZ, 'public');
const PORTA = Number(process.env.PORT || 3400);
const PROXY = process.env.DESPACHO_PROXY === '1';
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json', '.apk': 'application/vnd.android.package-archive', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };

// ── utilidades HTTP ─────────────────────────────────────────────────────────
// Referrer só com a origem: o mapa (OpenStreetMap) pede um Referer válido, e o código do link do entregador,
// que fica no caminho, nunca sai do nosso endereço.
const CABECALHOS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY' };

function json(res, status, corpo) {
  res.writeHead(status, { ...CABECALHOS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(corpo));
}
function arquivo(res, caminho, cache = 'no-cache') {
  if (!existsSync(caminho) || !statSync(caminho).isFile()) { res.writeHead(404, CABECALHOS); return res.end('Não encontrado'); }
  res.writeHead(200, { ...CABECALHOS, 'Content-Type': TIPOS[path.extname(caminho)] || 'application/octet-stream', 'Cache-Control': cache });
  createReadStream(caminho).pipe(res);
}
async function corpoJson(req, limite = 6_000_000) {
  const partes = [];
  let total = 0;
  for await (const p of req) {
    total += p.length;
    if (total > limite) throw new R.Recusa('Conteúdo grande demais.', 413);
    partes.push(p);
  }
  if (!total) return {};
  try { return JSON.parse(Buffer.concat(partes).toString('utf8')); } catch { throw new R.Recusa('JSON inválido.'); }
}
const cookies = (req) => Object.fromEntries((req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
const ip = (req) => (PROXY && req.headers['x-forwarded-for']?.split(',')[0].trim()) || req.socket.remoteAddress || '';
const enderecoPublico = (req) => process.env.DESPACHO_URL?.replace(/\/$/, '') || `${PROXY ? 'https' : 'http'}://${req.headers.host}`;

// limite de tentativas de senha: 8 erros em 15 minutos por endereço
const tentativas = new Map();
function podeTentar(quem) {
  const t = tentativas.get(quem);
  return !t || t.ate < Date.now() || t.n < 8;
}
function contarErro(quem) {
  const t = tentativas.get(quem);
  if (!t || t.ate < Date.now()) tentativas.set(quem, { n: 1, ate: Date.now() + 15 * 60_000 });
  else t.n++;
}

// O que entra no registro de alterações (por rota do painel) e quais campos da resposta vão junto.
const ACOES = {
  'POST /api/operacoes': 'Criou operação', 'POST /api/operacoes/:id/importar': 'Importou lista', 'POST /api/operacoes/:id/pontos': 'Procurou endereços no mapa',
  'POST /api/operacoes/:id/rotas': 'Montou rota manual', 'POST /api/operacoes/:id/rotas/automaticas': 'Montou rotas', 'POST /api/operacoes/:id/rotas/distribuir': 'Distribuiu entregadores',
  'POST /api/operacoes/:id/recomecar': 'Recomeçou a operação', 'POST /api/operacoes/:id/apagar': 'Apagou a operação',
  'PATCH /api/entregas/:id': 'Editou entrega', 'DELETE /api/entregas/:id': 'Removeu entrega da lista', 'POST /api/entregas/:id/desfecho': 'Registrou desfecho pelo painel', 'POST /api/entregas/:id/acompanhamento': 'Gerou link de acompanhamento',
  'POST /api/locais': 'Criou local', 'PATCH /api/locais/:id': 'Editou local', 'POST /api/locais/:id/confirmar': 'Confirmou endereços do local', 'POST /api/locais/:id/unir': 'Juntou locais',
  'POST /api/entregadores': 'Cadastrou entregador', 'PATCH /api/entregadores/:id': 'Editou entregador', 'POST /api/entregadores/:id/link': 'Gerou link do entregador',
  'PATCH /api/rotas/:id': 'Alterou rota', 'DELETE /api/rotas/:id': 'Desfez rota', 'POST /api/rotas/:id/paradas/:local/mover': 'Moveu parada', 'POST /api/rotas/:id/link': 'Gerou link da rota',
  'POST /api/usuarios': 'Criou usuário', 'PATCH /api/usuarios/:id': 'Alterou usuário', 'POST /api/usuarios/:id/senha': 'Gerou senha nova de usuário',
  'POST /api/email': 'Enviou e-mail', 'POST /api/conta/chave-api': 'Gerou chave da API',
};
const RESULTADO_REGISTRADO = new Set(['id', 'nome', 'entregas', 'rotas', 'paradas', 'login', 'papel', 'ativo', 'estado', 'com_ponto', 'locais_novos']);

// ── rotas ───────────────────────────────────────────────────────────────────
const rotas = [];
/** acesso: 'aberto' | 'painel' (sessão, com banco) | 'sessao' (sessão, sem abrir transação) | 'entregador' (código do link da rota, ou do aplicativo + rota) | 'motorista' (código do aplicativo) | 'acompanhamento' (código de quem recebe) | 'api' (chave da conta) */
function rota(metodo, caminho, acesso, fn) {
  const nomes = [];
  const re = new RegExp('^' + caminho.replace(/:([a-z_]+)/g, (_, n) => { nomes.push(n); return '([^/]+)'; }) + '$');
  rotas.push({ metodo, re, nomes, acesso, fn, caminho });
}
const numero = (v) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new R.Recusa('Identificador inválido.'); return n; };

// páginas
// Raiz: com sessão abre o painel; sem sessão, a página de apresentação do Vapt (com o botão Entrar).
/**
 * Sessão do painel: põe em c.conta e c.usuario quem está mexendo. O usuário é conferido a cada pedido: desativado
 * (ou apagado) perde o acesso na hora. Sessão de antes dos usuários vale como o usuário principal da conta.
 */
async function abrirSessao(c) {
  const s = lerSessao(cookies(c.req).sessao);
  if (!s) return;
  const u = await plataforma.um(
    `SELECT id, login, nome, papel, principal FROM usuarios WHERE conta_id = $1 AND ativo AND ${s.usuario ? 'id = $2' : 'principal'}`,
    s.usuario ? [s.conta, s.usuario] : [s.conta]).catch(() => null);
  if (!u) return;
  c.conta = s.conta;
  c.usuario = u;
}
const redirecionar = (res, para) => { res.writeHead(302, { ...CABECALHOS, Location: para, 'Cache-Control': 'no-store' }); res.end(); };
const comSessao = async (c) => { await abrirSessao(c); return Boolean(c.conta); };
rota('GET', '/', 'aberto', async (c) => arquivo(c.res, path.join(PUBLICO, (await comSessao(c)) ? 'painel.html' : 'landing.html')));
rota('GET', '/painel', 'aberto', async (c) => ((await comSessao(c)) ? arquivo(c.res, path.join(PUBLICO, 'painel.html')) : redirecionar(c.res, '/entrar')));
rota('GET', '/entrar', 'aberto', async (c) => ((await comSessao(c)) ? redirecionar(c.res, '/painel') : arquivo(c.res, path.join(PUBLICO, 'entrar.html'))));
// aplicativo Android (APK gerado com o Bubblewrap a partir deste site; a chave fica fora do repositório).
// O APK abre o endereço do qual foi gerado: cada endereço tem o seu, posto em public/ na hora da publicação.
rota('GET', '/Vapt.apk', 'aberto', (c) => {
  const apk = path.join(PUBLICO, 'Vapt.apk');
  if (!existsSync(apk)) throw new R.Recusa('Aplicativo ainda não disponível.', 404);
  c.res.setHeader('Content-Disposition', 'attachment; filename="Vapt.apk"');
  return arquivo(c.res, apk);
});
rota('GET', '/api/aplicativo', 'aberto', () => ({ apk: existsSync(path.join(PUBLICO, 'Vapt.apk')) }));
rota('GET', '/Despacho.apk', 'aberto', (c) => redirecionar(c.res, '/Vapt.apk'));
// link de instalação do painel (Android e iPhone): o que se manda para quem coordena
rota('GET', '/instalar', 'aberto', (c) => arquivo(c.res, path.join(PUBLICO, 'instalar.html')));
// Apresentação do modo restaurante (proposta de piloto), aberta e fora dos buscadores
rota('GET', '/ideia', 'aberto', (c) => arquivo(c.res, path.join(PUBLICO, 'ideia.html')));
rota('GET', '/e/:codigo', 'aberto', (c) => arquivo(c.res, path.join(PUBLICO, 'entregador.html')));
rota('GET', '/rotas/:id/imprimir', 'painel', (c) => arquivo(c.res, path.join(PUBLICO, 'imprimir.html')));
rota('GET', '/a/:codigo', 'aberto', (c) => arquivo(c.res, path.join(PUBLICO, 'acompanhar.html')));
// service worker na raiz, para valer para as páginas do entregador e do acompanhamento
rota('GET', '/sw.js', 'aberto', (c) => arquivo(c.res, path.join(PUBLICO, 'sw.js')));
// Aplicativo do entregador: /m/<código> é o endereço fixo dele (as rotas que estão com ele). É esse que se instala.
rota('GET', '/m/:codigo', 'aberto', (c) => arquivo(c.res, path.join(PUBLICO, 'app.html')));
// Código de rota aberta pelo aplicativo: g.<código do aplicativo>.<número da rota>
const CODIGO_APP = /^g\.([\w-]+)\.(\d+)$/;
function manifesto(res, inicio, nome, curto) {
  res.writeHead(200, { ...CABECALHOS, 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(JSON.stringify({
    id: inicio, name: nome, short_name: curto, lang: 'pt-BR', display: 'standalone', orientation: 'portrait',
    start_url: inicio, scope: '/', background_color: '#ffffff', theme_color: '#ffffff', description: 'Vapt: rotas e entregas, da Sort Tecnologia.',
    icons: [{ src: '/assets/icone-192.png', sizes: '192x192', type: 'image/png' }, { src: '/assets/icone-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }],
  }));
}
// Painel da central instalado no celular de quem coordena. Nome diferente do aplicativo do entregador: quem
// entrega e coordena (o caso da IMAGO) fica com os dois na tela inicial e precisa distinguir.
rota('GET', '/manifesto.webmanifest', 'aberto', (c) => manifesto(c.res, '/painel', 'Vapt Central', 'Vapt Central'));
rota('GET', '/m/:codigo/manifesto.webmanifest', 'aberto', (c) => manifesto(c.res, `/m/${c.p.codigo}`, 'Vapt Entrega', 'Vapt Entrega'));
// rota aberta pelo link avulso: o atalho abre direto aquela rota; aberta pelo aplicativo, instala o aplicativo
rota('GET', '/e/:codigo/manifesto.webmanifest', 'aberto', (c) => {
  const app = CODIGO_APP.exec(c.p.codigo);
  if (app) manifesto(c.res, `/m/${app[1]}`, 'Vapt Entrega', 'Vapt Entrega');
  else manifesto(c.res, `/e/${c.p.codigo}`, 'Rota de entregas', 'Rota');
});
// Aplicativo Android (APK que abre o sistema por dentro): o Android só tira a barra de endereço se o site declarar
// a impressão digital da chave que assinou o APK. DESPACHO_ANDROID_SHA256 aceita mais de uma, separadas por vírgula.
rota('GET', '/.well-known/assetlinks.json', 'aberto', (c) => {
  const digitais = String(process.env.DESPACHO_ANDROID_SHA256 ?? '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
  const pacote = process.env.DESPACHO_ANDROID_PACOTE || 'br.tec.sort.despacho';
  c.res.writeHead(200, { ...CABECALHOS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'max-age=300' });
  c.res.end(JSON.stringify(digitais.length ? [{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: pacote, sha256_cert_fingerprints: digitais } }] : []));
});
// saúde: para o painel de hospedagem saber se o serviço está de pé (inclui o banco)
rota('GET', '/saude', 'aberto', async () => { await plataforma('SELECT 1'); return { ok: true }; });

// sessão
rota('POST', '/api/entrar', 'aberto', async (c) => {
  const quem = ip(c.req);
  if (!podeTentar(quem)) throw new R.Recusa('Muitas tentativas. Aguarde alguns minutos.', 429);
  const { conta = '', usuario = '', senha = '' } = await corpoJson(c.req);
  // usuário em branco = o login principal da conta (o de sempre: o próprio identificador da conta)
  const slug = String(conta).trim().toLowerCase(), login = String(usuario).trim().toLowerCase() || slug;
  const reg = await plataforma.um(
    `SELECT u.id, u.conta_id, u.senha_hash, u.senha_provisoria FROM usuarios u JOIN contas k ON k.id = u.conta_id
      WHERE k.slug = $1 AND u.login = $2 AND u.ativo`, [slug, login]);
  if (!reg || !conferirSenha(senha, reg.senha_hash)) { contarErro(quem); throw new R.Recusa('Conta, usuário ou senha incorreta.', 401); }
  await plataforma('UPDATE usuarios SET ultimo_acesso_em = now() WHERE id = $1', [reg.id]);
  await plataforma('UPDATE contas SET ultimo_acesso_em = now() WHERE id = $1', [reg.conta_id]);
  c.res.setHeader('Set-Cookie', `sessao=${criarSessao(reg.conta_id, reg.id)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${14 * 86400}${PROXY ? '; Secure' : ''}`);
  // senha provisória (gerada por quem criou o usuário): a tela de entrada pede a senha nova antes de abrir o painel
  return { ok: true, trocar_senha: reg.senha_provisoria };
});
rota('POST', '/api/sair', 'aberto', (c) => { c.res.setHeader('Set-Cookie', 'sessao=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'); return { ok: true }; });
rota('GET', '/api/eu', 'painel', async (c) => ({
  conta: await plataforma.um('SELECT slug, nome, desenvolvedor, (chave_api_hash IS NOT NULL) AS tem_chave_api FROM contas WHERE id = $1', [c.conta]),
  usuario: await plataforma.um('SELECT id, login, nome, papel, principal, senha_provisoria FROM usuarios WHERE id = $1', [c.usuario.id]),
}));
// Trocar a própria senha: no primeiro acesso (senha provisória) e, depois, nas configurações. Pede a senha atual.
rota('POST', '/api/conta/senha', 'painel', async (c) => {
  const quem = ip(c.req);
  if (!podeTentar(quem)) throw new R.Recusa('Muitas tentativas. Aguarde alguns minutos.', 429);
  const { atual = '', nova = '' } = await corpoJson(c.req);
  const reg = await plataforma.um('SELECT senha_hash FROM usuarios WHERE id = $1', [c.usuario.id]);
  if (!reg || !conferirSenha(atual, reg.senha_hash)) { contarErro(quem); throw new R.Recusa('A senha atual não confere.', 400); }
  const n = String(nova);
  if (n.length < 8) throw new R.Recusa('A senha nova precisa ter pelo menos 8 caracteres.');
  if (n.length > 200) throw new R.Recusa('Senha longa demais.');
  if (n === String(atual)) throw new R.Recusa('A senha nova precisa ser diferente da atual.');
  const h = hashSenha(n);
  await plataforma('UPDATE usuarios SET senha_hash = $1, senha_provisoria = false WHERE id = $2', [h, c.usuario.id]);
  // o principal é o login de sempre da conta: a senha da conta acompanha (os caminhos antigos leem dali)
  if (c.usuario.principal) await plataforma('UPDATE contas SET senha_hash = $1, senha_provisoria = false WHERE id = $2', [h, c.conta]);
  return { ok: true };
});

// ── usuários da conta ──
// Várias pessoas na mesma conta, cada uma com o seu login. O administrador da conta cria, gera senha nova,
// muda o papel e desativa. A senha nova é provisória e aparece uma vez, na resposta.
const LOGIN = /^[a-z0-9._-]{2,40}$/;
const exigirAdministrador = (c) => { if (c.usuario?.papel !== 'administrador') throw new R.Recusa('Só o administrador da conta mexe em usuários.', 403); };
const usuarioDaConta = async (c) => {
  const u = await plataforma.um('SELECT id, login, nome, papel, principal, ativo FROM usuarios WHERE id = $1 AND conta_id = $2', [c.p.id, c.conta]).catch(() => null);
  if (!u) throw new R.Recusa('Usuário não encontrado.', 404);
  return u;
};
rota('GET', '/api/usuarios', 'painel', async (c) => {
  exigirAdministrador(c);
  return plataforma('SELECT id, login, nome, papel, principal, ativo, senha_provisoria, ultimo_acesso_em, criado_em FROM usuarios WHERE conta_id = $1 ORDER BY principal DESC, ativo DESC, nome', [c.conta]);
});
rota('POST', '/api/usuarios', 'painel', async (c) => {
  exigirAdministrador(c);
  const d = await corpoJson(c.req);
  const login = String(d.login ?? '').trim().toLowerCase(), nome = String(d.nome ?? '').trim().slice(0, 80);
  const papel = d.papel === 'administrador' ? 'administrador' : 'operador';
  if (!nome) throw new R.Recusa('Informe o nome da pessoa.');
  if (!LOGIN.test(login)) throw new R.Recusa('Usuário: de 2 a 40 letras minúsculas, números, ponto, hífen ou sublinhado, sem espaço nem acento.');
  if (await plataforma.um('SELECT 1 FROM usuarios WHERE conta_id = $1 AND login = $2', [c.conta, login])) throw new R.Recusa('Já existe um usuário com esse login nesta conta.', 409);
  const senha = novaSenha();
  const u = await plataforma.um('INSERT INTO usuarios (conta_id, login, nome, senha_hash, senha_provisoria, papel) VALUES ($1, $2, $3, $4, true, $5) RETURNING id, login, nome, papel',
    [c.conta, login, nome, hashSenha(senha), papel]);
  const conta = await plataforma.um('SELECT slug FROM contas WHERE id = $1', [c.conta]);
  return { ...u, conta: conta.slug, senha };
});
rota('POST', '/api/usuarios/:id/senha', 'painel', async (c) => {
  exigirAdministrador(c);
  const u = await usuarioDaConta(c);
  const senha = novaSenha(), h = hashSenha(senha);
  // o principal segue a senha da conta (o gatilho do banco leva a senha da conta para ele)
  if (u.principal) await plataforma('UPDATE contas SET senha_hash = $1, senha_provisoria = true WHERE id = $2', [h, c.conta]);
  else await plataforma('UPDATE usuarios SET senha_hash = $1, senha_provisoria = true WHERE id = $2', [h, u.id]);
  const conta = await plataforma.um('SELECT slug FROM contas WHERE id = $1', [c.conta]);
  return { id: u.id, login: u.login, nome: u.nome, conta: conta.slug, senha };
});
rota('PATCH', '/api/usuarios/:id', 'painel', async (c) => {
  exigirAdministrador(c);
  const u = await usuarioDaConta(c);
  const d = await corpoJson(c.req);
  const ativo = d.ativo === undefined ? u.ativo : !!d.ativo;
  const papel = d.papel === undefined ? u.papel : d.papel === 'administrador' ? 'administrador' : 'operador';
  const nome = d.nome === undefined ? u.nome : String(d.nome).trim().slice(0, 80);
  if (!nome) throw new R.Recusa('Informe o nome da pessoa.');
  if (u.id === c.usuario.id && (!ativo || papel !== 'administrador')) throw new R.Recusa('Você não pode desativar nem tirar o seu próprio papel de administrador.');
  if (u.papel === 'administrador' && u.ativo && (!ativo || papel !== 'administrador')) {
    const outros = await plataforma.um("SELECT count(*) AS n FROM usuarios WHERE conta_id = $1 AND papel = 'administrador' AND ativo AND id <> $2", [c.conta, u.id]);
    if (!outros.n) throw new R.Recusa('A conta precisa de pelo menos um administrador ativo.');
  }
  return plataforma.um('UPDATE usuarios SET ativo = $1, papel = $2, nome = $3 WHERE id = $4 RETURNING id, login, nome, papel, ativo', [ativo, papel, nome, u.id]);
});
// quem fez o quê (as últimas alterações da conta)
rota('GET', '/api/alteracoes', 'painel', (c) => c.q('SELECT usuario, acao, detalhe, em FROM alteracoes ORDER BY em DESC, id DESC LIMIT $1', [Math.min(500, Math.max(1, Number(c.url.searchParams.get('limite')) || 100))]));

// ── envio por e-mail ──
// O painel escolhe o destinatário e o link; o texto vem dos modelos de email.js. Só links deste sistema, e um
// limite por conta, para o envio não virar disparo em nome da Sort.
const enviosEmail = new Map(); // conta → { n, ate }
rota('GET', '/api/email', 'painel', () => ({ ligado: emailLigado() }));
rota('POST', '/api/email', 'painel', async (c) => {
  const d = await corpoJson(c.req);
  if (!emailValido(d.para)) throw new R.Recusa('Escreva um e-mail válido.');
  const agora = Date.now(), uso = enviosEmail.get(c.conta);
  if (uso && uso.ate > agora && uso.n >= 40) throw new R.Recusa('Limite de e-mails por hora atingido. Tente mais tarde.', 429);
  const base = enderecoPublico(c.req);
  const nome = String(d.nome ?? '').trim().slice(0, 60);
  let modelo, dados;
  if (d.modelo === 'acesso') {
    // dados de acesso: o desenvolvedor manda os de qualquer conta; o administrador, os dos usuários da conta dele
    const eu = await plataforma.um('SELECT slug, desenvolvedor FROM contas WHERE id = $1', [c.conta]);
    const conta = String(d.conta ?? '').trim().toLowerCase();
    const daMinhaConta = conta === eu?.slug && c.usuario?.papel === 'administrador';
    if (!eu?.desenvolvedor && !daMinhaConta) throw new R.Recusa('Só o administrador da conta envia dados de acesso.', 403);
    const alvo = await plataforma.um('SELECT k.slug, u.login FROM contas k JOIN usuarios u ON u.conta_id = k.id WHERE k.slug = $1 AND u.login = $2',
      [conta, String(d.usuario ?? '').trim().toLowerCase() || conta]);
    if (!alvo) throw new R.Recusa('Conta ou usuário não encontrado.', 404);
    modelo = 'acesso'; dados = { conta, usuario: alvo.login === conta ? '' : alvo.login, senha: String(d.senha ?? '').slice(0, 80), link: `${base}/entrar` };
  } else {
    let u;
    try { u = new URL(String(d.link ?? '')); } catch { throw new R.Recusa('Link inválido.'); }
    if (u.origin !== new URL(base).origin) throw new R.Recusa('Só dá para enviar links deste sistema.');
    const tipo = /^\/m\/[\w.-]+$/.test(u.pathname) ? 'entregador' : /^\/e\/[\w.-]+$/.test(u.pathname) ? 'rota' : /^\/a\/[\w.-]+$/.test(u.pathname) ? 'acompanhamento' : null;
    if (!tipo) throw new R.Recusa('Link inválido.');
    modelo = tipo; dados = { link: u.href, nome, rota: nome || 'rota de entregas' };
  }
  await enviarEmail(d.para, modelo, dados).catch((e) => { throw new R.Recusa(e.status ? e.message : 'O servidor de e-mail recusou o envio. Confira o endereço e tente de novo.', e.status ?? 502); });
  enviosEmail.set(c.conta, uso && uso.ate > agora ? { n: uso.n + 1, ate: uso.ate } : { n: 1, ate: agora + 3600_000 });
  return { ok: true };
});

// ── contas (só desenvolvedor) ──
// O desenvolvedor cria contas para outros e gera senha nova, pelo painel. A senha aparece uma vez, na resposta.
async function exigirDesenvolvedor(c) {
  const eu = await plataforma.um('SELECT desenvolvedor FROM contas WHERE id = $1', [c.conta]);
  if (!eu?.desenvolvedor) throw new R.Recusa('Só a conta de desenvolvedor mexe em contas.', 403);
}
const SLUG = /^[a-z0-9-]{2,40}$/;
rota('GET', '/api/dev/contas', 'painel', async (c) => {
  await exigirDesenvolvedor(c);
  return plataforma('SELECT slug, nome, desenvolvedor, senha_provisoria, ultimo_acesso_em, criado_em FROM contas ORDER BY criado_em');
});
rota('POST', '/api/dev/contas', 'painel', async (c) => {
  await exigirDesenvolvedor(c);
  const d = await corpoJson(c.req);
  const slug = String(d.slug ?? '').trim().toLowerCase(), nome = String(d.nome ?? '').trim().slice(0, 80);
  if (!SLUG.test(slug)) throw new R.Recusa('Identificador da conta: de 2 a 40 letras minúsculas, números ou hífen, sem espaço nem acento.');
  if (!nome) throw new R.Recusa('Informe o nome da conta.');
  if (await plataforma.um('SELECT 1 FROM contas WHERE slug = $1', [slug])) throw new R.Recusa('Já existe uma conta com esse identificador.', 409);
  const senha = novaSenha();
  await plataforma('INSERT INTO contas (slug, nome, senha_hash, desenvolvedor, senha_provisoria) VALUES ($1, $2, $3, $4, true)', [slug, nome, hashSenha(senha), !!d.desenvolvedor]);
  return { slug, nome, senha };
});
rota('POST', '/api/dev/contas/:slug/senha', 'painel', async (c) => {
  await exigirDesenvolvedor(c);
  const senha = novaSenha();
  const r = await plataforma('UPDATE contas SET senha_hash = $1, senha_provisoria = true WHERE slug = $2 RETURNING slug, nome', [hashSenha(senha), c.p.slug]);
  if (!r.length) throw new R.Recusa('Conta não encontrada.', 404);
  return { ...r[0], senha };
});
rota('POST', '/api/conta/chave-api', 'painel', async (c) => {
  const chave = `dsp_${novoCodigo(24)}`;
  await plataforma('UPDATE contas SET chave_api_hash = $1 WHERE id = $2', [resumo(chave), c.conta]);
  return { chave, aviso: 'Guarde agora: a chave não é mostrada de novo. Gerar outra invalida esta.' };
});

// avisos ao vivo para o painel (Server-Sent Events): a conexão fica aberta e recebe um aviso a cada mudança
rota('GET', '/api/ao-vivo', 'sessao', (c) => {
  c.res.writeHead(200, { ...CABECALHOS, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  c.res.write('retry: 4000\n\n');
  const parar = assinar(c.conta, (ev) => c.res.write(`data: ${JSON.stringify(ev)}\n\n`));
  const pulso = setInterval(() => c.res.write(': pulso\n\n'), 25_000);
  c.req.on('close', () => { clearInterval(pulso); parar(); });
});

// operações
rota('GET', '/api/operacoes', 'painel', (c) => c.q('SELECT o.id, o.nome, o.tipo, o.estado, (SELECT count(*) FROM entregas e WHERE e.operacao_id = o.id) AS entregas FROM operacoes o ORDER BY o.id DESC'));
rota('POST', '/api/operacoes', 'painel', async (c) => {
  const { nome = '', tipo = 'campanha' } = await corpoJson(c.req);
  if (!nome.trim()) throw new R.Recusa('Informe o nome.');
  return c.q.um('INSERT INTO operacoes (nome, tipo) VALUES ($1, $2) RETURNING id, nome, tipo, estado', [nome.trim().slice(0, 80), tipo === 'continua' ? 'continua' : 'campanha']);
});
rota('GET', '/api/operacoes/:id/resumo', 'painel', (c) => R.resumoOperacao(c.q, numero(c.p.id)));
rota('GET', '/api/operacoes/:id/entregas', 'painel', (c) => R.listarEntregas(c.q, numero(c.p.id), Object.fromEntries(c.url.searchParams)));
// Importa a lista e, em seguida, procura no mapa os endereços que vieram escritos (em segundo plano: quem importou
// não espera). Com `montar`, as rotas são montadas sozinhas quando a busca termina.
rota('POST', '/api/operacoes/:id/importar', 'painel', async (c) => {
  const id = numero(c.p.id);
  const { csv = '', montar = null } = await corpoJson(c.req);
  const linhas = lerCsv(csv);
  if (!linhas.length) throw new R.Recusa('Arquivo vazio ou sem cabeçalho.');
  if (!('nome' in linhas[0]) && !('medico' in linhas[0]) && !('destinatario' in linhas[0]) && !('cliente' in linhas[0])) throw new R.Recusa('O arquivo precisa de uma coluna "nome".');
  if ('cliente' in linhas[0] && !('nome' in linhas[0])) for (const l of linhas) l.nome = l.cliente;
  let plano = null;
  if (montar) {
    plano = { dia: String(montar.dia ?? ''), saida_min: montar.saida_min, max_entregas: Math.round(Number(montar.max_entregas)) };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(plano.dia)) throw new R.Recusa('Informe o dia das rotas.');
    if (!(plano.max_entregas >= 1 && plano.max_entregas <= 500)) throw new R.Recusa('Informe quantas entregas cabem em cada rota.');
  }
  const r = await R.importarLista(c.q, id, linhas);
  const procurando = r.entregas > 0 || !!plano;
  if (procurando) c.depois(() => procurarPontos(c.conta, id, plano));
  return { ...r, procurando };
});
// andamento da busca dos pontos no mapa; e o pedido de procurar de novo o que ficou sem ponto
rota('GET', '/api/operacoes/:id/pontos', 'painel', (c) => andamento(c.conta, numero(c.p.id)) ?? { estado: 'parado' });
rota('POST', '/api/operacoes/:id/pontos', 'painel', async (c) => {
  const id = numero(c.p.id);
  if (!(await c.q.um('SELECT 1 FROM operacoes WHERE id = $1', [id]))) throw new R.Recusa('Operação não encontrada.', 404);
  c.depois(() => procurarPontos(c.conta, id));
  return { ok: true };
});
rota('GET', '/api/operacoes/:id/locais', 'painel', (c) => R.listarLocais(c.q, numero(c.p.id)));
rota('GET', '/api/operacoes/:id/rotas', 'painel', (c) => R.listarRotas(c.q, numero(c.p.id)));
rota('POST', '/api/operacoes/:id/rotas', 'painel', async (c) => { c.avisar({ tipo: 'rotas' }); return R.criarRota(c.q, numero(c.p.id), await corpoJson(c.req)); });
rota('GET', '/api/operacoes/:id/rotas/mapa', 'painel', (c) => R.mapaRotas(c.q, numero(c.p.id)));
rota('POST', '/api/operacoes/:id/rotas/automaticas', 'painel', async (c) => { c.avisar({ tipo: 'rotas' }); return R.criarRotasAutomaticas(c.q, numero(c.p.id), await corpoJson(c.req)); });

// entregas
rota('GET', '/api/entregas/:id', 'painel', (c) => R.detalheEntrega(c.q, numero(c.p.id)));
rota('PATCH', '/api/entregas/:id', 'painel', async (c) => {
  const r = await R.editarEntrega(c.q, numero(c.p.id), await corpoJson(c.req));
  // endereço novo escrito no painel: procura o ponto no mapa em segundo plano, como depois de importar uma lista
  if (r.procurar) c.depois(() => procurarPontos(c.conta, r.operacao_id));
  c.avisar({ tipo: 'rotas' });
  return R.detalheEntrega(c.q, numero(c.p.id));
});
rota('DELETE', '/api/entregas/:id', 'painel', async (c) => {
  const r = await R.removerEntrega(c.q, numero(c.p.id));
  await plataforma('DELETE FROM acompanhamentos WHERE conta_id = $1 AND entrega_id = $2', [c.conta, r.id]);
  if (r.rota_removida) await plataforma('DELETE FROM links WHERE conta_id = $1 AND rota_id = $2', [c.conta, r.rota_id]);
  c.avisar({ tipo: 'rotas' });
  return { id: r.id, nome: r.nome };
});
rota('POST', '/api/entregas/:id/desfecho', 'painel', async (c) => {
  const id = numero(c.p.id), d = await corpoJson(c.req);
  const antes = await c.q.um('SELECT e.rota_id, t.nome FROM entregas e JOIN destinatarios t ON t.id = e.destinatario_id WHERE e.id = $1', [id]);
  await R.registrarDesfecho(c.q, id, d, 'painel');
  c.avisar({ tipo: 'desfecho', rota_id: antes?.rota_id ?? null, entrega_id: id, desfecho: d.desfecho, nome: antes?.nome, autor: 'painel' });
  return { ok: true };
});

// locais
rota('POST', '/api/locais', 'painel', async (c) => ({ id: await R.salvarLocal(c.q, null, await corpoJson(c.req)) }));
rota('PATCH', '/api/locais/:id', 'painel', async (c) => ({ id: await R.salvarLocal(c.q, numero(c.p.id), await corpoJson(c.req)) }));
rota('POST', '/api/locais/:id/confirmar', 'painel', async (c) => ({ confirmados: await R.confirmarLocal(c.q, numero(c.p.id), numero((await corpoJson(c.req)).operacao_id)) }));
rota('POST', '/api/locais/:id/unir', 'painel', async (c) => { await R.unirLocais(c.q, numero(c.p.id), numero((await corpoJson(c.req)).destino_id)); return { ok: true }; });

// entregadores
rota('GET', '/api/entregadores', 'painel', (c) => c.q('SELECT id, nome, telefone FROM entregadores WHERE ativo ORDER BY nome'));
rota('POST', '/api/entregadores', 'painel', async (c) => {
  const { nome = '', telefone = '' } = await corpoJson(c.req);
  if (!nome.trim()) throw new R.Recusa('Informe o nome.');
  return c.q.um('INSERT INTO entregadores (nome, telefone) VALUES ($1, $2) RETURNING id, nome, telefone', [nome.trim().slice(0, 80), String(telefone).slice(0, 30)]);
});

// Link do aplicativo do entregador. Devolve o que já existe; `trocar` gera outro e derruba o anterior.
rota('POST', '/api/entregadores/:id/link', 'painel', async (c) => {
  const id = numero(c.p.id);
  const { trocar = false } = await corpoJson(c.req);
  if (!(await c.q.um('SELECT 1 FROM entregadores WHERE id = $1 AND ativo', [id]))) throw new R.Recusa('Entregador não encontrado.', 404);
  let acesso = trocar ? null : await plataforma.um('SELECT codigo FROM acessos WHERE conta_id = $1 AND entregador_id = $2 AND revogado_em IS NULL', [c.conta, id]);
  if (!acesso) {
    await plataforma('UPDATE acessos SET revogado_em = now() WHERE conta_id = $1 AND entregador_id = $2 AND revogado_em IS NULL', [c.conta, id]);
    acesso = { codigo: novoCodigo() };
    await plataforma('INSERT INTO acessos (codigo, conta_id, entregador_id) VALUES ($1, $2, $3)', [acesso.codigo, c.conta, id]);
  }
  return { link: `${enderecoPublico(c.req)}/m/${acesso.codigo}` };
});
// o que o aplicativo mostra: quem é e as rotas que estão com ele
rota('GET', '/api/m/:codigo', 'motorista', async (c) => ({
  entregador: c.entregadorNome,
  remetente: (await plataforma.um('SELECT nome FROM contas WHERE id = $1', [c.conta])).nome,
  rotas: await R.rotasDoEntregador(c.q, c.entregadorId),
}));

rota('PATCH', '/api/entregadores/:id', 'painel', async (c) => R.salvarEntregador(c.q, numero(c.p.id), await corpoJson(c.req)));
rota('POST', '/api/operacoes/:id/rotas/distribuir', 'painel', async (c) => { c.avisar({ tipo: 'rotas' }); return R.distribuirEntregadores(c.q, numero(c.p.id)); });
// volta a operação ao começo (limpar os testes): pede o nome da operação escrito
rota('POST', '/api/operacoes/:id/recomecar', 'painel', async (c) => {
  const { rota_ids, ...r } = await R.recomecarOperacao(c.q, numero(c.p.id), await corpoJson(c.req));
  if (rota_ids.length) await plataforma('DELETE FROM links WHERE conta_id = $1 AND rota_id = ANY($2::bigint[])', [c.conta, rota_ids]);
  c.avisar({ tipo: 'rotas' });
  return r;
});
// apaga a operação (pede o nome escrito); com `cadastro`, também quem e onde só existia por causa dela
rota('POST', '/api/operacoes/:id/apagar', 'painel', async (c) => {
  const { rota_ids, ...r } = await R.apagarOperacao(c.q, numero(c.p.id), await corpoJson(c.req));
  if (rota_ids.length) await plataforma('DELETE FROM links WHERE conta_id = $1 AND rota_id = ANY($2::bigint[])', [c.conta, rota_ids]);
  c.avisar({ tipo: 'rotas' });
  return r;
});
rota('GET', '/api/operacoes/:id/desempenho', 'painel', (c) => R.desempenho(c.q, numero(c.p.id)));

// planilha da operação (prestação de contas): uma linha por entrega, com quem recebeu e quando
const FUSO = process.env.DESPACHO_FUSO || 'America/Fortaleza';
const quandoBR = (d) => (d ? new Date(d).toLocaleString('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '') : '');
const diaBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : ''); // o banco devolve a data como 'AAAA-MM-DD'
function situacaoTexto(e) {
  if (e.estado === 'entregue') return 'Entregue';
  if (e.estado === 'em_rota') return 'Em rota';
  if (e.estado === 'cancelada') return 'Cancelada';
  if (e.estado === 'falhou') return R.DESFECHOS[e.desfecho] ?? 'Não entregue';
  if (e.desfecho === 'mudou_endereco' && !e.local_id) return 'Mudou de endereço (falta o novo)';
  if (!e.local_id) return 'Sem local';
  return e.endereco_estado === 'confirmado' ? 'Pronta para sair' : 'Endereço a confirmar';
}
rota('GET', '/api/operacoes/:id/situacoes', 'painel', (c) => R.contarSituacoes(c.q, numero(c.p.id)));
rota('GET', '/api/operacoes/:id/planilha', 'painel', async (c) => {
  const situacao = c.url.searchParams.get('situacao') || 'todas';
  const { operacao, linhas, recorte } = await R.exportar(c.q, numero(c.p.id), situacao);
  const csv = escreverCsv(
    ['Posição', 'Nome', 'Documento', 'Local', 'Endereço', 'Cidade', 'Complemento', 'Volumes', 'Situação', 'Recebido por', 'Entregue em', 'Tentativas', 'Última tentativa', 'Registrado por', 'Registrado em', 'Rota', 'Dia da rota', 'Distância do local (m)', 'Foto', 'Assinatura', 'Observação'],
    linhas.map((e) => [e.posicao, e.nome, e.documento, e.local, e.endereco, e.cidade, e.complemento, e.quantidade, situacaoTexto(e), e.recebido_por, quandoBR(e.entregue_em), e.tentativas,
      e.tentativas && e.estado !== 'entregue' ? R.DESFECHOS[e.desfecho] ?? '' : '', e.registrado_por, quandoBR(e.registrado_em), e.rota, diaBR(e.rota_dia), e.distancia_m, e.tem_foto ? 'sim' : '', e.tem_assinatura ? 'sim' : '', e.observacao]));
  const nome = (chave(operacao).toLowerCase().replace(/ /g, '-') || 'entregas') + (situacao === 'todas' ? '' : `-${chave(recorte).toLowerCase().replace(/ /g, '-')}`);
  c.res.writeHead(200, { ...CABECALHOS, 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${nome}.csv"` });
  c.res.end(csv);
});

// link de acompanhamento para quem recebe
async function novoAcompanhamento(conta, entregaId, req) {
  const codigo = novoCodigo();
  await plataforma('INSERT INTO acompanhamentos (token_hash, conta_id, entrega_id) VALUES ($1, $2, $3)', [resumo(codigo), conta, entregaId]);
  return `${enderecoPublico(req)}/a/${codigo}`;
}
rota('POST', '/api/entregas/:id/acompanhamento', 'painel', async (c) => {
  const id = numero(c.p.id);
  if (!(await c.q.um('SELECT 1 FROM entregas WHERE id = $1', [id]))) throw new R.Recusa('Entrega não encontrada.', 404);
  return { link: await novoAcompanhamento(c.conta, id, c.req) };
});
rota('GET', '/api/a/:codigo', 'acompanhamento', async (c) => ({
  remetente: (await plataforma.um('SELECT nome FROM contas WHERE id = $1', [c.conta])).nome,
  ...(await R.acompanhar(c.q, c.entregaId)),
}));

// rotas de entrega
rota('GET', '/api/rotas/:id', 'painel', (c) => R.detalheRota(c.q, numero(c.p.id)));
rota('PATCH', '/api/rotas/:id', 'painel', async (c) => {
  const id = numero(c.p.id), d = await corpoJson(c.req);
  await R.editarRota(c.q, id, d);
  // voltou para a separação: o link avulso da rota deixa de abrir (o aplicativo do entregador já esconde rota em montagem)
  if (d.estado === 'montando') await plataforma('UPDATE links SET revogado_em = now() WHERE conta_id = $1 AND rota_id = $2 AND revogado_em IS NULL', [c.conta, id]);
  c.avisar({ tipo: 'rotas' });
  return R.detalheRota(c.q, id);
});
rota('DELETE', '/api/rotas/:id', 'painel', async (c) => {
  const id = numero(c.p.id);
  const voltaram = await R.desfazerRota(c.q, id);
  c.avisar({ tipo: 'rotas' });
  await plataforma('DELETE FROM links WHERE conta_id = $1 AND rota_id = $2', [c.conta, id]);
  return { voltaram };
});
// tira uma parada da rota: para outra rota (rota_id) ou de volta para a fila (sem rota_id)
rota('POST', '/api/rotas/:id/paradas/:local/mover', 'painel', async (c) => {
  const id = numero(c.p.id);
  const { rota_id: destino = null } = await corpoJson(c.req);
  const r = await R.moverParada(c.q, id, numero(c.p.local), destino ? numero(destino) : null);
  c.avisar({ tipo: 'rotas' });
  if (r.rota_removida) await plataforma('DELETE FROM links WHERE conta_id = $1 AND rota_id = $2', [c.conta, id]);
  return r;
});
rota('POST', '/api/rotas/:id/link', 'painel', async (c) => {
  const id = numero(c.p.id);
  await R.editarRota(c.q, id, { estado: 'liberada' });
  c.avisar({ tipo: 'rotas' });
  const codigo = novoCodigo();
  await plataforma('UPDATE links SET revogado_em = now() WHERE conta_id = $1 AND rota_id = $2 AND revogado_em IS NULL', [c.conta, id]);
  await plataforma('INSERT INTO links (token_hash, conta_id, rota_id) VALUES ($1, $2, $3)', [resumo(codigo), c.conta, id]);
  return { link: `${enderecoPublico(c.req)}/e/${codigo}` };
});

// comprovante (foto)
rota('GET', '/arquivos/:nome', 'painel', (c) => {
  if (!/^[\w-]+\.(jpg|png|webp)$/.test(c.p.nome)) throw new R.Recusa('Arquivo inválido.', 404);
  arquivo(c.res, path.join(PASTA_ARQUIVOS, c.conta, c.p.nome), 'private, max-age=3600');
});

// O entregador terminou uma parada fora da ordem: o que falta é reordenado a partir de onde ele está. Isso consulta
// o serviço de ruas, que pode demorar; por isso roda depois da resposta, e o registro dele nunca espera por isso.
const reordenando = new Set();
function reordenarDepois(conta, rotaId) {
  const tarefa = comConta(conta, (q) => R.reordenarRestantes(q, rotaId))
    .then((mudou) => { if (mudou) publicar(conta, { tipo: 'rotas' }); })
    .catch((e) => console.error('[reordenar]', rotaId, e.message))
    .finally(() => reordenando.delete(tarefa));
  reordenando.add(tarefa);
}
/** Para os testes e para o desligamento: espera as reordenações em curso terminarem. */
export const reordenacoesEmCurso = () => Promise.all([...reordenando]);

// Quem fez o registro: pelo aplicativo, o próprio entregador (numa rota da equipe, cada um aparece com o seu nome e
// é por esse nome que o desempenho conta); pelo link avulso da rota, o entregador da rota.
async function quemRegistra(c) {
  if (c.entregadorNome) return c.entregadorNome;
  return (await c.q.um("SELECT CASE WHEN r.equipe THEN 'Equipe' ELSE g.nome END AS nome FROM rotas r LEFT JOIN entregadores g ON g.id = r.entregador_id WHERE r.id = $1", [c.rotaId]))?.nome || 'entregador';
}
// entregador (acesso pelo código do link)
rota('GET', '/api/e/:codigo', 'entregador', async (c) => ({ ...(await R.detalheRota(c.q, c.rotaId)), desfechos: R.DESFECHOS }));
rota('POST', '/api/e/:codigo/entregas/:id/desfecho', 'entregador', async (c) => {
  const id = numero(c.p.id);
  const d = await corpoJson(c.req);
  const e = await c.q.um('SELECT rota_id, local_id FROM entregas WHERE id = $1', [id]);
  if (!e || e.rota_id !== c.rotaId) throw new R.Recusa('Essa entrega não está nesta rota.', 404);
  const foto = d.desfecho === 'entregue' && d.foto ? salvarFoto(c.conta, id, d.foto) : '';
  const assinatura = d.desfecho === 'entregue' && d.assinatura ? salvarAssinatura(c.conta, id, d.assinatura) : '';
  const quem = await quemRegistra(c);
  await R.registrarDesfecho(c.q, id, { ...d, foto, assinatura }, quem);
  const nome = (await c.q.um('SELECT t.nome FROM entregas e JOIN destinatarios t ON t.id = e.destinatario_id WHERE e.id = $1', [id]))?.nome;
  c.avisar({ tipo: 'desfecho', rota_id: c.rotaId, entrega_id: id, desfecho: d.desfecho, nome, recebido_por: String(d.recebido_por ?? '').slice(0, 120), autor: quem });
  // mudou e disse para onde: a entrega já segue para o lugar novo (parada desta rota, outra rota ou a fila)
  const mudanca = d.desfecho === 'mudou_endereco' && (d.novo_local_id || String(d.novo_local ?? '').trim())
    ? await R.encaminharMudanca(c.q, id, c.rotaId, { local_id: d.novo_local_id, local_nome: d.novo_local, incluir: d.incluir !== false }, quem) : null;
  if (mudanca) {
    c.avisar({ tipo: 'rotas' });
    if (mudanca.procurar) c.depois(() => procurarPontos(c.conta, mudanca.operacao_id));
    if (mudanca.reordenar) c.depois(() => reordenarDepois(c.conta, mudanca.reordenar));
  }
  const furou = !!e.local_id && await R.furouAOrdem(c.q, c.rotaId, [e.local_id]);
  if (furou) c.depois(() => reordenarDepois(c.conta, c.rotaId));
  return { ok: true, reordenando: furou || mudanca?.reordenar === c.rotaId, mudanca };
});
// para onde a pessoa pode ter mudado: endereços já conhecidos dela e, com ?busca=, locais pelo nome ou endereço
rota('GET', '/api/e/:codigo/entregas/:id/destinos', 'entregador', async (c) => {
  const id = numero(c.p.id);
  const e = await c.q.um('SELECT rota_id FROM entregas WHERE id = $1', [id]);
  if (!e || e.rota_id !== c.rotaId) throw new R.Recusa('Essa entrega não está nesta rota.', 404);
  return R.destinosDeMudanca(c.q, id, c.rotaId, String(c.url.searchParams.get('busca') ?? '').slice(0, 80));
});
// várias entregas da rota de uma vez, com o mesmo desfecho (a recepção recebe por todos; a clínica está fechada)
rota('POST', '/api/e/:codigo/desfechos', 'entregador', async (c) => {
  const d = await corpoJson(c.req);
  const ids = Array.isArray(d.entrega_ids) ? d.entrega_ids : [];
  // a mesma foto vale para todas: grava uma vez, com o número da primeira entrega no nome
  const foto = d.desfecho === 'entregue' && d.foto && ids.length ? salvarFoto(c.conta, numero(ids[0]), d.foto) : '';
  const assinatura = d.desfecho === 'entregue' && d.assinatura && ids.length ? salvarAssinatura(c.conta, numero(ids[0]), d.assinatura) : '';
  const quem = await quemRegistra(c);
  const r = await R.registrarDesfechoEmLote(c.q, c.rotaId, ids, { ...d, foto, assinatura }, quem);
  const n = r.registradas.length;
  if (n) c.avisar({ tipo: 'desfecho', rota_id: c.rotaId, desfecho: d.desfecho, autor: quem, recebido_por: String(d.recebido_por ?? '').slice(0, 120), quantas: n,
    nome: n === 1 ? r.registradas[0].nome : `${n} entregas${r.local ? ` em ${r.local}` : ''}` });
  const furou = n > 0 && await R.furouAOrdem(c.q, c.rotaId, r.local_ids);
  if (furou) c.depois(() => reordenarDepois(c.conta, c.rotaId));
  return { ok: true, registradas: n, ignoradas: r.ignoradas, reordenando: furou };
});
// deixar uma parada para depois: ela vai para o fim da rota e o resto é reordenado a partir de onde ele está
rota('POST', '/api/e/:codigo/paradas/:local/adiar', 'entregador', async (c) => {
  const r = await R.adiarParada(c.q, c.rotaId, numero(c.p.local));
  const quem = await quemRegistra(c);
  c.avisar({ tipo: 'rotas' });
  c.avisar({ tipo: 'adiada', rota_id: c.rotaId, nome: r.nome, autor: quem });
  return { ok: true };
});
// onde o entregador está (o celular manda enquanto a rota está aberta e ele deixou compartilhar)
const ultimaPosicao = new Map();
rota('POST', '/api/e/:codigo/posicao', 'entregador', async (c) => {
  const agora = Date.now(), chave = `${c.conta}:${c.rotaId}`;
  // rota que não está na rua recusa sempre, mesmo em rajada: é assim que o celular fica sabendo que pode parar
  if (!(await c.q.um("SELECT 1 FROM rotas WHERE id = $1 AND estado = 'liberada'", [c.rotaId]))) throw new R.Recusa('A rota não está em andamento.', 409);
  if (agora - (ultimaPosicao.get(chave) ?? 0) < 3000) return { ok: true, ignorada: true };
  const p = await R.registrarPosicao(c.q, c.rotaId, await corpoJson(c.req, 2000));
  ultimaPosicao.set(chave, agora); // só conta a que foi aceita: uma posição recusada não segura a seguinte
  c.avisar({ tipo: 'posicao', rota_id: c.rotaId, ...p });
  return { ok: true };
});

// API de integração (outros sistemas criam e consultam entregas; ex.: pedido do Bistroo)
rota('POST', '/api/v1/entregas', 'api', async (c) => {
  const d = await corpoJson(c.req);
  const nomeOp = String(d.operacao ?? 'Pedidos').trim().slice(0, 80) || 'Pedidos';
  const ref = String(d.ref_externa ?? '').trim().slice(0, 80);
  if (ref) {
    const ja = await c.q.um('SELECT id, estado FROM entregas WHERE ref_externa = $1', [ref]);
    if (ja) return { ...ja, repetida: true };
  }
  const op = (await c.q.um("SELECT id FROM operacoes WHERE nome = $1 AND estado = 'aberta' ORDER BY id DESC LIMIT 1", [nomeOp]))
    ?? (await c.q.um("INSERT INTO operacoes (nome, tipo) VALUES ($1, 'continua') RETURNING id", [nomeOp]));
  const dest = await R.garantirDestinatario(c.q, { nome: d.destinatario?.nome ?? '', documento: d.destinatario?.documento ?? '', telefone: d.destinatario?.telefone ?? '' });
  if (!d.local?.nome) throw new R.Recusa('Informe local.nome (o endereço de entrega).');
  const localId = await R.garantirLocal(c.q, d.local.nome, { endereco: d.local.endereco, cidade: d.local.cidade, lat: Number(d.local.lat), lng: Number(d.local.lng) });
  // endereço informado agora por quem pediu: já nasce confirmado
  await c.q(
    `INSERT INTO enderecos (destinatario_id, local_id, complemento, estado, confirmado_em) VALUES ($1, $2, $3, 'confirmado', now())
     ON CONFLICT (conta_id, destinatario_id, local_id) DO UPDATE SET estado = 'confirmado', confirmado_em = now()`, [dest.id, localId, String(d.complemento ?? '')]);
  const nova = await c.q.um(
    `INSERT INTO entregas (operacao_id, destinatario_id, local_id, complemento, descricao, quantidade, origem, ref_externa, observacao)
     VALUES ($1, $2, $3, $4, $5, $6, 'API', $7, $8) RETURNING id, estado`,
    [op.id, dest.id, localId, String(d.complemento ?? ''), String(d.descricao ?? '').slice(0, 500), Math.max(1, Math.round(Number(d.quantidade) || 1)), ref, String(d.observacao ?? '').slice(0, 500)]);
  c.avisar({ tipo: 'rotas' });
  return { ...nova, acompanhamento: await novoAcompanhamento(c.conta, nova.id, c.req) };
});
rota('GET', '/api/v1/entregas/:ref', 'api', async (c) => {
  const e = await c.q.um('SELECT id, estado, desfecho, recebido_por, entregue_em, tentativas FROM entregas WHERE ref_externa = $1', [c.p.ref]);
  if (!e) throw new R.Recusa('Entrega não encontrada.', 404);
  return e;
});

function salvarFoto(conta, entregaId, dataUrl) {
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
  if (!m) throw new R.Recusa('Foto em formato não aceito.');
  const dados = Buffer.from(m[2], 'base64');
  if (dados.length > 4_000_000) throw new R.Recusa('Foto grande demais.', 413);
  const assinatura = { jpeg: [0xff, 0xd8, 0xff], png: [0x89, 0x50, 0x4e], webp: [0x52, 0x49, 0x46] }[m[1]];
  if (!assinatura.every((b, i) => dados[i] === b)) throw new R.Recusa('Foto inválida.');
  const pasta = path.join(PASTA_ARQUIVOS, conta);
  mkdirSync(pasta, { recursive: true });
  const nome = `${entregaId}-${novoCodigo(6)}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
  writeFileSync(path.join(pasta, nome), dados);
  return nome;
}

/** A assinatura chega como PNG desenhado no celular; vai para a mesma pasta das fotos, com o nome marcando o que é. */
function salvarAssinatura(conta, entregaId, dataUrl) {
  if (!/^data:image\/png;base64,/.test(String(dataUrl))) throw new R.Recusa('Assinatura em formato não aceito.');
  return salvarFoto(conta, `${entregaId}-assinatura`, dataUrl);
}

// ── atendimento ─────────────────────────────────────────────────────────────
async function atender(req, res) {
  const url = new URL(req.url, 'http://x');
  const caminho = decodeURIComponent(url.pathname);
  if (req.method === 'GET' && caminho.startsWith('/assets/')) {
    const alvo = path.join(PUBLICO, caminho);
    if (!alvo.startsWith(path.join(PUBLICO, 'assets'))) { res.writeHead(403, CABECALHOS); return res.end(); }
    return arquivo(res, alvo);
  }
  for (const r of rotas) {
    if (r.metodo !== req.method) continue;
    const m = r.re.exec(caminho);
    if (!m) continue;
    const c = { req, res, url, p: Object.fromEntries(r.nomes.map((n, i) => [n, m[i + 1]])) };
    const responder = (saida) => { if (!res.writableEnded && !res.headersSent && saida !== undefined) json(res, 200, saida); };
    const avisos = [], depois = [];
    c.depois = (fn) => depois.push(fn); // roda depois de gravar e responder (o que não pode segurar a resposta)
    c.avisar = (evento) => avisos.push(evento);

    if (r.acesso === 'aberto') return responder(await r.fn(c));
    if (r.acesso === 'sessao') {
      await abrirSessao(c);
      if (!c.conta) throw new R.Recusa('Sessão expirada. Entre de novo.', 401);
      return responder(await r.fn(c));
    }
    if (r.acesso === 'painel') {
      await abrirSessao(c);
      if (!c.conta) {
        if (caminho.startsWith('/api/')) throw new R.Recusa('Sessão expirada. Entre de novo.', 401);
        res.writeHead(302, { ...CABECALHOS, Location: '/' });
        return res.end();
      }
    } else if (r.acesso === 'motorista' || (r.acesso === 'entregador' && CODIGO_APP.test(c.p.codigo))) {
      // pelo aplicativo: o código é do entregador; a rota (quando há) vem junto e é conferida dentro da transação
      const partes = CODIGO_APP.exec(c.p.codigo);
      const acesso = await plataforma.um('SELECT conta_id, entregador_id FROM acessos WHERE codigo = $1 AND revogado_em IS NULL', [partes ? partes[1] : c.p.codigo]);
      if (!acesso) throw new R.Recusa('Link do aplicativo inválido ou substituído. Peça um novo a quem organiza as entregas.', 404);
      c.conta = acesso.conta_id;
      c.entregadorId = acesso.entregador_id;
      if (partes) c.rotaId = Number(partes[2]);
    } else if (r.acesso === 'entregador') {
      const link = await plataforma.um('SELECT conta_id, rota_id FROM links WHERE token_hash = $1 AND revogado_em IS NULL', [resumo(c.p.codigo)]);
      if (!link) throw new R.Recusa('Link inválido ou substituído. Peça um novo a quem montou a rota.', 404);
      c.conta = link.conta_id;
      c.rotaId = link.rota_id;
    } else if (r.acesso === 'acompanhamento') {
      const a = await plataforma.um('SELECT conta_id, entrega_id FROM acompanhamentos WHERE token_hash = $1', [resumo(c.p.codigo)]);
      if (!a) throw new R.Recusa('Link de acompanhamento inválido.', 404);
      c.conta = a.conta_id;
      c.entregaId = a.entrega_id;
    } else if (r.acesso === 'api') {
      const chave = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
      const reg = chave && (await plataforma.um('SELECT id FROM contas WHERE chave_api_hash = $1', [resumo(chave)]));
      if (!reg) throw new R.Recusa('Chave de API ausente ou inválida.', 401);
      c.conta = reg.id;
    }
    const saida = await comConta(c.conta, async (q) => {
      c.q = q;
      if (c.entregadorId) {
        // quem saiu da lista de entregadores perde o aplicativo; rota que mudou de mãos (ou voltou a ser montada) some dele
        const g = await q.um('SELECT nome FROM entregadores WHERE id = $1 AND ativo', [c.entregadorId]);
        if (!g) throw new R.Recusa('Este acesso foi desativado. Fale com quem organiza as entregas.', 404);
        c.entregadorNome = g.nome;
        if (c.rotaId && !(await q.um("SELECT 1 FROM rotas WHERE id = $1 AND (entregador_id = $2 OR equipe) AND estado <> 'montando'", [c.rotaId, c.entregadorId]))) throw new R.Recusa('Essa rota não está mais com você. Volte para a lista de rotas.', 404);
      }
      const feito = await r.fn(c);
      // quem fez o quê: toda alteração feita pelo painel fica registrada com o usuário (sem o corpo do pedido,
      // que pode ter senha; só o que identifica o alvo)
      if (r.acesso === 'painel' && req.method !== 'GET' && c.usuario && ACOES[`${r.metodo} ${r.caminho}`]) {
        const detalhe = { ...c.p, ...(feito && typeof feito === 'object' && !Array.isArray(feito) ? Object.fromEntries(Object.entries(feito).filter(([k, v]) => RESULTADO_REGISTRADO.has(k) && (typeof v !== 'object' || v === null))) : {}) };
        await q('INSERT INTO alteracoes (usuario_id, usuario, acao, detalhe) VALUES ($1, $2, $3, $4)', [c.usuario.id, c.usuario.nome, ACOES[`${r.metodo} ${r.caminho}`], JSON.stringify(detalhe)]);
      }
      return feito;
    });
    for (const evento of avisos) publicar(c.conta, evento); // só depois de gravado: quem recebe o aviso já encontra o dado
    responder(saida);
    for (const fn of depois) fn();
    return;
  }
  if (caminho.startsWith('/api/')) return json(res, 404, { erro: 'Rota não encontrada.' });
  res.writeHead(404, CABECALHOS);
  res.end('Não encontrado');
}

export const servidor = http.createServer((req, res) => {
  atender(req, res).catch((e) => {
    if (res.headersSent) return res.end();
    if (e instanceof R.Recusa) return json(res, e.status, { erro: e.message });
    if (e.code === '23505') return json(res, 409, { erro: 'Registro repetido.' });
    console.error('[erro]', req.method, req.url, e);
    json(res, 500, { erro: 'Erro interno.' });
  });
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Em produção a sessão não pode depender de um segredo criado no disco do contêiner (ele some a cada publicação).
  if (process.env.NODE_ENV === 'production' && !process.env.DESPACHO_SEGREDO) { console.error('Defina DESPACHO_SEGREDO (texto longo e aleatório) antes de subir em produção.'); process.exit(1); }
  // DESPACHO_DB_ADMIN (endereço do superusuário do Postgres): primeira publicação num banco novo. O servidor cria
  // os papéis e o banco antes de migrar. Depois da primeira subida a variável pode (e deve) ser apagada.
  if (process.env.DESPACHO_DB_ADMIN) {
    try {
      const { prepararBanco } = await import('../banco/preparar.mjs');
      const { URL_DONO, URL_APP } = await import('./banco.js');
      const r = await prepararBanco({ admin: process.env.DESPACHO_DB_ADMIN, dono: URL_DONO, app: URL_APP });
      console.log(`Banco "${r.banco}" ${r.criado ? 'criado' : 'conferido'}. Agora DESPACHO_DB_ADMIN pode ser apagada das variáveis do serviço.`);
    } catch (e) {
      console.error(`Não consegui preparar o banco: ${e.message}`);
      process.exit(1);
    }
  }
  try {
    // DESPACHO_MIGRAR=1: aplica as migrações pendentes antes de atender (precisa de DESPACHO_DB_DONO)
    if (process.env.DESPACHO_MIGRAR === '1') { const feitas = await migrar(); if (feitas.length) console.log(`Migrações aplicadas: ${feitas.join(', ')}`); }
    // DESPACHO_DEV_SENHA: cria a conta "developer" na primeira subida, com essa senha, sem terminal no servidor.
    // Se a conta já existe, não mexe (trocar a senha é pelo painel ou pelo comando criar-conta).
    if (process.env.DESPACHO_DEV_SENHA) {
      const nova = await plataforma(`INSERT INTO contas (slug, nome, senha_hash, desenvolvedor) VALUES ('developer', 'Developer', $1, true)
        ON CONFLICT (slug) DO NOTHING RETURNING slug`, [hashSenha(process.env.DESPACHO_DEV_SENHA)]);
      if (nova.length) console.log('Conta "developer" criada com a senha de DESPACHO_DEV_SENHA. A variável pode ser apagada.');
      // Esqueceu a senha do developer e não tem terminal: DESPACHO_DEV_REDEFINIR=1 + DESPACHO_DEV_SENHA nova, uma
      // subida, e a senha volta a ser essa. Depois apague DESPACHO_DEV_REDEFINIR (senão toda subida redefine).
      else if (process.env.DESPACHO_DEV_REDEFINIR === '1') {
        await plataforma("UPDATE contas SET senha_hash = $1, senha_provisoria = false WHERE slug = 'developer'", [hashSenha(process.env.DESPACHO_DEV_SENHA)]);
        console.log('Senha da conta "developer" redefinida para a de DESPACHO_DEV_SENHA. Apague DESPACHO_DEV_REDEFINIR.');
      }
    }
    const b = await conferirBanco();
    servidor.listen(PORTA, () => console.log(`Vapt em http://localhost:${PORTA} (banco: ${b.papel}, ${b.contas} conta(s))`));
  } catch (e) {
    console.error(`Não consegui conectar ao banco: ${e.message}\nRode "npm run banco:local" (Postgres ligado) ou confira DESPACHO_DB_APP.`);
    process.exit(1);
  }
  // desligamento pedido pela hospedagem: para de aceitar, termina o que está em curso e fecha o banco
  for (const sinal of ['SIGTERM', 'SIGINT']) process.on(sinal, () => { servidor.close(() => encerrarBanco().finally(() => process.exit(0))); servidor.closeAllConnections?.(); });
}
