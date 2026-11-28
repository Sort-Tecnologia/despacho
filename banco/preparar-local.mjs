// Prepara o Postgres do computador de quem desenvolve: cria os papéis (senha "dev"), o banco `despacho` e aplica
// as migrações. Pode rodar de novo sem estragar nada. Na VPS quem faz isso é o próprio servidor, na primeira
// subida, quando DESPACHO_DB_ADMIN está definido (ver docs/IMPLANTACAO.md).
import { prepararBanco } from './preparar.mjs';
import { migrar } from '../src/migrar.js';
import { URL_DONO, URL_APP } from '../src/banco.js';

const ADMIN = process.env.DESPACHO_DB_ADMIN || 'postgres://postgres:dev@localhost:5433/postgres';
try {
  const r = await prepararBanco({ admin: ADMIN, dono: URL_DONO, app: URL_APP });
  if (r.criado) console.log(`Banco "${r.banco}" criado.`);
} catch (e) {
  console.error(e.message);
  console.error('O Postgres está ligado? Se o superusuário for outro, informe DESPACHO_DB_ADMIN no .env.');
  process.exit(1);
}
const feitas = await migrar();
console.log(feitas.length ? `Migrações aplicadas:\n  ${feitas.join('\n  ')}` : 'Banco já está em dia.');
process.exit(0); // src/banco.js abre o conjunto de conexões do servidor; aqui ele não é usado e não deve segurar o processo
