// Banco: Postgres, um banco para todas as contas. Cada requisição roda numa transação que começa dizendo de
// qual conta ela é (set_config local à transação); o RLS do banco só deixa ver e gravar o que é daquela conta.
import pg from 'pg';

pg.types.setTypeParser(20, (v) => Number(v));   // bigint → número (ids e contagens cabem com folga)
pg.types.setTypeParser(1700, (v) => Number(v)); // numeric
pg.types.setTypeParser(1082, (v) => v);         // date → 'AAAA-MM-DD'

export const URL_DONO = process.env.DESPACHO_DB_DONO || 'postgres://despacho_dono:dev@localhost:5433/despacho';
export const URL_APP = process.env.DESPACHO_DB_APP || 'postgres://despacho_app:dev@localhost:5433/despacho';

const pool = new pg.Pool({
  connectionString: URL_APP,
  max: Number(process.env.DESPACHO_DB_CONEXOES || 10),
  idleTimeoutMillis: 30_000,
  options: '-c search_path=despacho -c TimeZone=America/Sao_Paulo',
  application_name: 'despacho',
});
pool.on('error', (e) => console.error('[banco] conexão perdida:', e.message));

export const encerrarBanco = () => pool.end();

// `q` é o que as rotas usam: q(sql, params) devolve as linhas; q.um devolve a primeira (ou undefined).
function consultor(cliente) {
  const q = async (sql, params = []) => (await cliente.query(sql, params)).rows;
  q.um = async (sql, params = []) => (await cliente.query(sql, params)).rows[0];
  q.contar = async (sql, params = []) => (await cliente.query(sql, params)).rowCount;
  return q;
}

/** Roda fn(q) numa transação da conta. Desfaz tudo se fn lançar erro. */
export async function comConta(contaId, fn) {
  if (!contaId) throw new Error('Consulta ao banco sem conta.');
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    await cliente.query("SELECT set_config('despacho.conta_id', $1, true)", [contaId]);
    const r = await fn(consultor(cliente));
    await cliente.query('COMMIT');
    return r;
  } catch (e) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    cliente.release();
  }
}

/** Consultas às tabelas de plataforma (contas, links), que não têm conta definida ainda. */
export const plataforma = consultor(pool);

export async function conferirBanco() {
  return plataforma.um('SELECT current_user AS papel, (SELECT count(*) FROM contas) AS contas');
}
