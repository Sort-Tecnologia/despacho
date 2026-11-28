// Prepara o Postgres do computador de quem desenvolve: cria os papéis (senha "dev"), o banco `despacho` e aplica
// as migrações. Pode rodar de novo sem estragar nada. Na VPS os papéis são criados à mão, com senhas fortes.
import pg from 'pg';
import { migrar } from '../src/migrar.js';

const ADMIN = process.env.DESPACHO_DB_ADMIN || 'postgres://postgres:dev@localhost:5433/postgres';
const BANCO = 'despacho';

const admin = new pg.Client({ connectionString: ADMIN });
try {
  await admin.connect();
} catch (e) {
  console.error(`Não consegui conectar como administrador em ${ADMIN.replace(/:[^:@/]*@/, ':***@')}: ${e.message}`);
  console.error('O Postgres está ligado? Se o superusuário for outro, informe DESPACHO_DB_ADMIN no .env.');
  process.exit(1);
}
try {
  for (const papel of ['despacho_dono', 'despacho_app']) {
    const existe = (await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [papel])).rowCount;
    if (!existe) await admin.query(`CREATE ROLE ${papel} LOGIN NOBYPASSRLS PASSWORD 'dev'`);
  }
  if (!(await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [BANCO])).rowCount) {
    await admin.query(`CREATE DATABASE ${BANCO} OWNER despacho_dono`);
    await admin.query(`REVOKE ALL ON DATABASE ${BANCO} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${BANCO} TO despacho_app`);
    console.log(`Banco "${BANCO}" criado.`);
  }
  await admin.query("ALTER ROLE despacho_app SET statement_timeout = '15s'");
  await admin.query("ALTER ROLE despacho_app SET idle_in_transaction_session_timeout = '30s'");
} finally {
  await admin.end();
}
const feitas = await migrar();
console.log(feitas.length ? `Migrações aplicadas:\n  ${feitas.join('\n  ')}` : 'Banco já está em dia.');
