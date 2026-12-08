// Senhas (scrypt), sessão do painel (cookie assinado) e códigos de link.
import { scryptSync, randomBytes, timingSafeEqual, createHmac, createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PASTA_DADOS = path.join(RAIZ, 'dados');
export const PASTA_ARQUIVOS = path.resolve(process.env.DESPACHO_ARQUIVOS || path.join(PASTA_DADOS, 'arquivos'));

function segredo() {
  if (process.env.DESPACHO_SEGREDO) return process.env.DESPACHO_SEGREDO;
  const arq = path.join(PASTA_DADOS, 'segredo.txt');
  if (!existsSync(arq)) { mkdirSync(PASTA_DADOS, { recursive: true }); writeFileSync(arq, randomBytes(32).toString('hex')); }
  return readFileSync(arq, 'utf8').trim();
}
const SEGREDO = segredo();

export function hashSenha(senha) {
  const sal = randomBytes(16);
  return `scrypt$${sal.toString('hex')}$${scryptSync(senha, sal, 32).toString('hex')}`;
}
export function conferirSenha(senha, guardado) {
  const [tipo, sal, hash] = String(guardado ?? '').split('$');
  if (tipo !== 'scrypt' || !sal || !hash) return false;
  const a = scryptSync(String(senha ?? ''), Buffer.from(sal, 'hex'), 32), b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

const assinar = (texto) => createHmac('sha256', SEGREDO).update(texto).digest('base64url');
const DIAS_SESSAO = 14;

/** Sessão do painel: conta e usuário. Sessão antiga (de antes dos usuários) não tem usuário: vale o principal. */
export function criarSessao(contaId, usuarioId = null) {
  const corpo = Buffer.from(JSON.stringify({ c: contaId, u: usuarioId, e: Date.now() + DIAS_SESSAO * 864e5 })).toString('base64url');
  return `${corpo}.${assinar(corpo)}`;
}
/** Devolve { conta, usuario } (usuario pode ser null) ou null. */
export function lerSessao(valor) {
  const [corpo, assinatura] = String(valor ?? '').split('.');
  if (!corpo || !assinatura) return null;
  const a = Buffer.from(assinatura), b = Buffer.from(assinar(corpo));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const { c, u, e } = JSON.parse(Buffer.from(corpo, 'base64url').toString());
    return e > Date.now() && c ? { conta: c, usuario: u ?? null } : null;
  } catch { return null; }
}

export const novoCodigo = (bytes = 18) => randomBytes(bytes).toString('base64url');
export const resumo = (texto) => createHash('sha256').update(String(texto)).digest('hex');
/** Senha legível para ditar: sem caracteres que se confundem. */
export function novaSenha(tamanho = 12) {
  const alfabeto = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(randomBytes(tamanho), (b) => alfabeto[b % alfabeto.length]).join('');
}
