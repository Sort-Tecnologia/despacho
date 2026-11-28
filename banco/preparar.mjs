// Prepara um Postgres para o Despacho: cria os dois papéis, o banco e as permissões. Pode rodar quantas vezes
// for preciso sem estragar nada; a cada vez as senhas dos papéis ficam iguais às dos endereços informados.
//   despacho_dono  dono do banco: aplica as migrações
//   despacho_app   papel do servidor: sujeito ao isolamento por conta (RLS)
// Quem chama: `npm run banco:local` (computador) e o próprio servidor na subida, quando DESPACHO_DB_ADMIN está
// definido (primeira publicação num Postgres novo).
import pg from 'pg';

const PAPEIS = { dono: 'despacho_dono', app: 'despacho_app' };
const esconder = (url) => String(url).replace(/:[^:@/]*@/, ':***@');

function ler(url, papel) {
  let u;
  try { u = new URL(url); } catch { throw new Error(`Endereço do banco inválido para ${papel}.`); }
  const banco = decodeURIComponent(u.pathname.slice(1));
  if (decodeURIComponent(u.username) !== papel) throw new Error(`O endereço de ${papel} precisa usar o usuário "${papel}" (veio "${decodeURIComponent(u.username)}").`);
  if (!u.password) throw new Error(`O endereço de ${papel} está sem senha.`);
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(banco)) throw new Error(`Nome de banco inválido no endereço de ${papel}: "${banco}".`);
  return { senha: decodeURIComponent(u.password), banco };
}

/**
 * @param admin  endereço de um superusuário do Postgres (o usuário criado junto com o serviço)
 * @param dono   endereço que o Despacho usa para migrar: postgres://despacho_dono:<senha>@host:porta/<banco>
 * @param app    endereço que o servidor usa: postgres://despacho_app:<senha>@host:porta/<banco>
 * @returns { banco, criado }  criado = true quando o banco não existia
 */
export async function prepararBanco({ admin, dono, app }) {
  const d = ler(dono, PAPEIS.dono), a = ler(app, PAPEIS.app);
  if (d.banco !== a.banco) throw new Error(`Os dois endereços precisam apontar para o mesmo banco ("${d.banco}" e "${a.banco}").`);
  const cliente = new pg.Client({ connectionString: admin });
  try {
    await cliente.connect();
  } catch (e) {
    throw new Error(`Não consegui conectar como administrador em ${esconder(admin)}: ${e.message}`);
  }
  try {
    // O Postgres não aceita parâmetro em CREATE/ALTER ROLE: o próprio banco monta o comando, com o nome e a senha
    // devidamente escapados (format %I e %L).
    const rodar = async (modelo, ...valores) => cliente.query((await cliente.query(`SELECT format($1::text, ${valores.map((_, i) => `$${i + 2}::text`).join(', ')}) AS sql`, [modelo, ...valores])).rows[0].sql);
    for (const [papel, senha] of [[PAPEIS.dono, d.senha], [PAPEIS.app, a.senha]]) {
      const existe = (await cliente.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [papel])).rowCount;
      await rodar(`${existe ? 'ALTER' : 'CREATE'} ROLE %I LOGIN NOBYPASSRLS PASSWORD %L`, papel, senha);
    }
    const criado = !(await cliente.query('SELECT 1 FROM pg_database WHERE datname = $1', [d.banco])).rowCount;
    if (criado) await rodar('CREATE DATABASE %I OWNER %I', d.banco, PAPEIS.dono);
    await rodar('REVOKE ALL ON DATABASE %I FROM PUBLIC', d.banco);
    await rodar('GRANT CONNECT ON DATABASE %I TO %I', d.banco, PAPEIS.app);
    await rodar("ALTER ROLE %I SET statement_timeout = '15s'", PAPEIS.app);
    await rodar("ALTER ROLE %I SET idle_in_transaction_session_timeout = '30s'", PAPEIS.app);
    return { banco: d.banco, criado };
  } finally {
    await cliente.end();
  }
}
