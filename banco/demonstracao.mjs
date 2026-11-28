// Monta uma conta de demonstração ("demo") com nomes fictícios, para ver o sistema funcionando sem tocar nos dados
// de verdade: uma operação, quatro paradas em Campina Grande, um entregador e uma rota de hoje já liberada.
// Rodar de novo apaga a conta "demo" inteira e monta outra. Mostra a senha do painel e o link do aplicativo.
//   npm run demo -- [nome do entregador]
import pg from 'pg';
import { URL_DONO, comConta, plataforma, encerrarBanco } from '../src/banco.js';
import { hashSenha, novaSenha, novoCodigo } from '../src/seguranca.js';
import * as R from '../src/regras.js';

const entregador = process.argv[2] || 'Davi';
const FUSO = process.env.DESPACHO_FUSO || 'America/Fortaleza';
const agora = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
const hoje = `${agora.year}-${agora.month}-${agora.day}`, minutos = Number(agora.hour) * 60 + Number(agora.minute);

const dono = new pg.Client({ connectionString: URL_DONO });
await dono.connect();
await dono.query("DELETE FROM despacho.contas WHERE slug = 'demo'");
const senha = novaSenha();
const conta = (await dono.query("INSERT INTO despacho.contas (slug, nome, senha_hash) VALUES ('demo', 'Demonstração', $1) RETURNING id", [hashSenha(senha)])).rows[0].id;
await dono.end();

const LOCAIS = {
  'Edifício Central': { lat: -7.2172, lng: -35.8811, endereco: 'Rua de exemplo, 100', horarios: [[480, 720], [840, 1080]], observacao: 'Entregar na portaria' },
  'Clínica do Parque': { lat: -7.2139, lng: -35.8742, endereco: 'Avenida de exemplo, 250' },
  'Hospital do Norte': { lat: -7.2050, lng: -35.8830, endereco: 'Rua de exemplo, 48' },
  'Consultório Bela Vista': { lat: -7.2290, lng: -35.8990, endereco: 'Travessa de exemplo, 12' },
};
const LISTA = [
  ['Ana Beatriz Lima', 'Edifício Central', '3º andar'], ['Bruno Carvalho', 'Edifício Central', 'Sala 501'], ['Carla Menezes', 'Edifício Central', ''],
  ['Diego Farias', 'Clínica do Parque', ''], ['Elaine Souto', 'Clínica do Parque', 'Recepção'],
  ['Fábio Nóbrega', 'Hospital do Norte', 'Ala B'], ['Gisele Andrade', 'Hospital do Norte', ''], ['Heitor Pessoa', 'Hospital do Norte', ''],
  ['Isabela Rocha', 'Consultório Bela Vista', ''],
];

const codigo = novoCodigo();
const saida = await comConta(conta, async (q) => {
  const op = await q.um("INSERT INTO operacoes (nome) VALUES ('Brindes de fim de ano') RETURNING id");
  await R.importarLista(q, op.id, LISTA.map(([nome, local, complemento], i) => ({ nome, documento: `${1000 + i}/XX`, local, complemento, posicao: String(i + 1) })));
  const locais = await R.listarLocais(q, op.id);
  for (const l of locais) {
    await R.salvarLocal(q, l.id, { ...LOCAIS[l.nome], cidade: 'Campina Grande' });
    await R.confirmarLocal(q, l.id, op.id);
  }
  await R.salvarLocal(q, null, { nome: 'Sede', lat: -7.2219, lng: -35.8869, cidade: 'Campina Grande', partida: true });
  const g = await q.um('INSERT INTO entregadores (nome) VALUES ($1) RETURNING id', [entregador]);
  // a rota sai "agora", para a previsão de chegada fazer sentido na hora em que se olha
  const rota = await R.criarRota(q, op.id, { dia: hoje, saida_min: Math.min(1439, minutos), entregador_id: g.id, local_ids: locais.map((l) => l.id) });
  await R.editarRota(q, rota.id, { estado: 'liberada' });
  return { entregador: g.id, rota };
});
await plataforma('INSERT INTO acessos (codigo, conta_id, entregador_id) VALUES ($1, $2, $3)', [codigo, conta, saida.entregador]);
await encerrarBanco();

console.log(`Conta de demonstração montada: ${saida.rota.paradas} paradas, ${saida.rota.entregas} entregas, rota de hoje liberada para ${entregador}.`);
console.log(`  painel: conta "demo", senha ${senha}`);
console.log(`  aplicativo do entregador: /m/${codigo}`);
