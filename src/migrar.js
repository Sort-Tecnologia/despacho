// Aplica as migrações de banco/migracoes que ainda não rodaram. Os arquivos seguem o formato do dbmate
// (`-- migrate:up` / `-- migrate:down`) e o registro fica em public.schema_migrations, como o dbmate faz:
// quem preferir pode usar o próprio dbmate no lugar deste script.
import pg from 'pg';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { URL_DONO } from './banco.js';

const PASTA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'banco', 'migracoes');

export async function migrar(url = URL_DONO) {
  const cliente = new pg.Client({ connectionString: url });
  await cliente.connect();
  const aplicadas = [];
  try {
    await cliente.query('CREATE TABLE IF NOT EXISTS public.schema_migrations (version varchar(128) PRIMARY KEY)');
    const feitas = new Set((await cliente.query('SELECT version FROM public.schema_migrations')).rows.map((r) => r.version));
    for (const arquivo of readdirSync(PASTA).filter((f) => f.endsWith('.sql')).sort()) {
      const versao = arquivo.split('_')[0];
      if (feitas.has(versao)) continue;
      const texto = readFileSync(path.join(PASTA, arquivo), 'utf8');
      const sobe = texto.split(/^-- migrate:up.*$/m)[1]?.split(/^-- migrate:down.*$/m)[0];
      if (!sobe?.trim()) throw new Error(`${arquivo}: sem bloco "-- migrate:up"`);
      await cliente.query('BEGIN');
      try {
        await cliente.query(sobe);
        await cliente.query('INSERT INTO public.schema_migrations (version) VALUES ($1)', [versao]);
        await cliente.query('COMMIT');
      } catch (e) {
        await cliente.query('ROLLBACK');
        throw new Error(`${arquivo}: ${e.message}`);
      }
      aplicadas.push(arquivo);
    }
  } finally {
    await cliente.end();
  }
  return aplicadas;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const feitas = await migrar();
  console.log(feitas.length ? `Migrações aplicadas:\n  ${feitas.join('\n  ')}` : 'Banco já está em dia.');
}
