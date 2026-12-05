// Cria uma conta (ou troca a senha de uma que já existe) e mostra a senha do painel uma única vez.
// Uso: npm run conta -- <identificador> "<Nome>" [--desenvolvedor]      ex.: npm run conta -- imago "IMAGO"
// A conta "developer" (ou com --desenvolvedor) cria contas para outros pelo painel.
import pg from 'pg';
import { URL_DONO } from './banco.js';
import { hashSenha, novaSenha } from './seguranca.js';

const [, , slug, nome] = process.argv;
if (!/^[a-z0-9-]{2,40}$/.test(slug ?? '')) {
  console.error('Uso: npm run conta -- <identificador em minúsculas> "<Nome>"');
  process.exit(1);
}
const senha = process.env.DESPACHO_SENHA_NOVA || novaSenha();
const cliente = new pg.Client({ connectionString: URL_DONO });
await cliente.connect();
try {
  const r = await cliente.query(
    `INSERT INTO despacho.contas (slug, nome, senha_hash, desenvolvedor) VALUES ($1, $2, $3, $4)
     ON CONFLICT (slug) DO UPDATE SET senha_hash = EXCLUDED.senha_hash, nome = coalesce(nullif($2, ''), despacho.contas.nome),
       desenvolvedor = despacho.contas.desenvolvedor OR EXCLUDED.desenvolvedor
     RETURNING (xmax = 0) AS nova, nome`, [slug, nome ?? slug, hashSenha(senha), slug === 'developer' || process.argv.includes('--desenvolvedor')]);
  console.log(`${r.rows[0].nova ? 'Conta criada' : 'Senha trocada'}: ${r.rows[0].nome}\n  conta: ${slug}\n  senha: ${senha}`);
} finally {
  await cliente.end();
}
