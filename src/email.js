// Envio por e-mail (dados de acesso, link do entregador, link de acompanhamento), pela caixa da Sort.
// O texto é sempre montado aqui, a partir de modelos fixos: o painel só escolhe o modelo e o destinatário. Assim o
// envio não serve para mandar qualquer coisa em nome da Sort.
// Variáveis (as mesmas do site da Sort): SMTP_HOST, SMTP_PORTA (465), SMTP_SEGURO (true), SMTP_USUARIO,
// SMTP_SENHA ou SMTP_SENHA_B64 (para senha com # ou aspas, que o painel de variáveis corta), SMTP_DE.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';

const PASTA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'assets', 'email');
const senha = () => (process.env.SMTP_SENHA_B64 ? Buffer.from(process.env.SMTP_SENHA_B64, 'base64').toString('utf8') : process.env.SMTP_SENHA);
let transporte = null;
function smtp() {
  if (!process.env.SMTP_HOST) return null;
  transporte ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORTA || 465),
    secure: String(process.env.SMTP_SEGURO || 'true') === 'true',
    auth: { user: process.env.SMTP_USUARIO, pass: senha() },
  });
  return transporte;
}
export const emailLigado = () => Boolean(process.env.SMTP_HOST);
export const emailValido = (e) => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z]{2,}$/i.test(String(e ?? '').trim());

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Corpo HTML: logo do Vapt, título, parágrafos, botão "Acesse aqui o sistema", detalhes e rodapé da Sort. */
function html({ titulo, paragrafos, link, detalhes = [] }) {
  const linhas = detalhes.map(([k, v]) => `<tr><td style="padding:4px 0;color:#6b6480;font-size:14px;width:90px">${esc(k)}</td><td style="padding:4px 0;font-size:16px;font-weight:700;color:#0d0422;font-family:Consolas,Menlo,monospace">${esc(v)}</td></tr>`).join('');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${esc(titulo)}</title></head>
<body style="margin:0;padding:0;background:#f7f6fa;font-family:Outfit,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0d0422">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f6fa;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #ebe8f1;border-radius:16px">
<tr><td style="padding:28px 32px 8px"><img src="cid:vapt" width="140" height="55" alt="Vapt" style="display:block;border:0"></td></tr>
<tr><td style="padding:8px 32px 0"><h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#0d0422">${esc(titulo)}</h1>
${paragrafos.map((p) => `<p style="margin:0 0 12px;font-size:16px;line-height:1.55;color:#332b48">${esc(p)}</p>`).join('')}
${linhas ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 16px;padding:14px 18px;background:#fff1e8;border-radius:12px;width:100%">${linhas}</table>` : ''}
</td></tr>
<tr><td style="padding:8px 32px 28px"><a href="${esc(link)}" style="display:inline-block;background:#ff5c1a;color:#0d0422;font-weight:700;font-size:16px;text-decoration:none;padding:14px 28px;border-radius:999px">Acesse aqui o sistema</a>
<p style="margin:16px 0 0;font-size:13px;color:#6b6480;line-height:1.5">Se o botão não abrir, copie este endereço no navegador:<br><a href="${esc(link)}" style="color:#c2410c;word-break:break-all">${esc(link)}</a></p></td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px"><tr><td style="padding:20px 8px" align="center">
<img src="cid:sort" width="88" height="30" alt="Sort Tecnologia" style="display:block;border:0;margin:0 auto 6px">
<p style="margin:0;font-size:12px;color:#6b6480">Vapt é uma solução Sort Tecnologia · <a href="https://sortecnologia.com.br" style="color:#6b6480">sortecnologia.com.br</a></p>
</td></tr></table>
</td></tr></table></body></html>`;
}

/**
 * Os modelos. `dados` vem do servidor (nunca texto livre do painel).
 * - acesso: { conta, usuario, senha, link }  dados de acesso (usuario em branco = o login principal da conta)
 * - entregador: { nome, link }           aplicativo do entregador (todas as rotas dele)
 * - rota: { rota, link }                 link avulso de uma rota
 * - acompanhamento: { link }             para quem vai receber acompanhar a entrega
 */
function montar(modelo, d) {
  switch (modelo) {
    case 'acesso': return {
      assunto: 'Seu acesso ao Vapt',
      titulo: 'Seu acesso ao Vapt',
      paragrafos: ['Sua conta no Vapt está pronta. Use os dados abaixo para entrar.', 'A senha é provisória: no primeiro acesso, o sistema pede para você escolher a sua.'],
      detalhes: [['Conta', d.conta], ...(d.usuario ? [['Usuário', d.usuario]] : []), ['Senha', d.senha]], link: d.link };
    case 'entregador': return {
      assunto: 'Suas rotas no Vapt',
      titulo: `Olá${d.nome ? `, ${d.nome}` : ''}! Suas rotas estão no Vapt`,
      paragrafos: ['Este é o seu aplicativo de entregas. As rotas liberadas para você aparecem nele sozinhas, com o caminho de cada parada.', 'No celular, abra o link e instale na tela inicial para ter sempre à mão.'],
      link: d.link };
    case 'rota': return {
      assunto: `Rota de entregas: ${d.rota}`,
      titulo: `Sua rota: ${d.rota}`,
      paragrafos: ['A rota de entregas já está pronta. Abra no celular para ver as paradas na ordem e registrar cada entrega.'],
      link: d.link };
    case 'acompanhamento': return {
      assunto: 'Acompanhe sua entrega',
      titulo: 'Sua entrega está a caminho',
      paragrafos: ['Pelo link abaixo você acompanha a entrega: quando sai, quando está chegando e quem recebeu.'],
      link: d.link };
    default: return null;
  }
}

/** Envia um dos modelos. Lança erro com mensagem para o painel quando não dá. */
export async function enviarEmail(para, modelo, dados) {
  const t = smtp();
  if (!t) throw Object.assign(new Error('O envio por e-mail ainda não foi configurado no servidor.'), { status: 503 });
  const m = montar(modelo, dados);
  if (!m) throw Object.assign(new Error('Tipo de envio desconhecido.'), { status: 400 });
  const texto = [m.titulo, '', ...m.paragrafos, '', ...m.detalhes?.map(([k, v]) => `${k}: ${v}`) ?? [], '', `Acesse aqui o sistema: ${m.link}`, '', 'Vapt é uma solução Sort Tecnologia.'].join('\n');
  await t.sendMail({
    from: { name: 'Vapt · Sort Tecnologia', address: process.env.SMTP_DE || process.env.SMTP_USUARIO },
    to: String(para).trim(),
    subject: m.assunto,
    text: texto,
    html: html(m),
    attachments: [
      { filename: 'vapt.png', path: path.join(PASTA, 'vapt.png'), cid: 'vapt' },
      { filename: 'sort.png', path: path.join(PASTA, 'sort.png'), cid: 'sort' },
    ],
  });
}

/** Para o teste: o HTML de um modelo, sem enviar. */
export const previa = (modelo, dados) => html(montar(modelo, dados));
