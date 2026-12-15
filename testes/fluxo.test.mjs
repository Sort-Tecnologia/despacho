// Teste do fluxo inteiro contra o Postgres local, numa conta de teste criada e apagada aqui.
// Cobre: senha, importação, isolamento entre contas, confirmação, rota, link do entregador, desfechos e a
// memória de endereços de uma campanha para a seguinte.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { URL_DONO, encerrarBanco } from '../src/banco.js';
import { hashSenha, criarSessao } from '../src/seguranca.js';
import { servidor } from '../src/servidor.js';
import { assinar } from '../src/aovivo.js';
import { buscasEmCurso } from '../src/pontos.js';
import http from 'node:http';

// Nos testes o serviço de ruas fica desligado: as rotas saem em linha reta, sem depender da internet.
process.env.DESPACHO_OSRM = 'off';
process.env.DESPACHO_GEOCODER = 'off';
process.env.DESPACHO_GEOCODER_INTERVALO_MS = '0';
const SUFIXO = Date.now().toString(36);
const contas = { a: `teste-a-${SUFIXO}`, b: `teste-b-${SUFIXO}` };
const SENHA = 'senha-de-teste';
let base, dono;

async function chamar(caminho, { metodo = 'GET', corpo, cookie, chave } = {}) {
  const r = await fetch(base + caminho, {
    method: metodo,
    headers: { ...(corpo ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(chave ? { Authorization: `Bearer ${chave}` } : {}) },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  return { status: r.status, dados: await r.json().catch(() => null), cookie: r.headers.get('set-cookie')?.split(';')[0] };
}
const entrar = async (conta) => (await chamar('/api/entrar', { metodo: 'POST', corpo: { conta, senha: SENHA } })).cookie;

before(async () => {
  dono = new pg.Client({ connectionString: URL_DONO });
  await dono.connect();
  for (const slug of Object.values(contas)) await dono.query('INSERT INTO despacho.contas (slug, nome, senha_hash) VALUES ($1, $1, $2)', [slug, hashSenha(SENHA)]);
  await new Promise((ok) => servidor.listen(0, ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(async () => {
  await buscasEmCurso();
  await dono.query('DELETE FROM despacho.contas WHERE slug = ANY($1)', [Object.values(contas)]);
  await dono.end();
  await new Promise((ok) => servidor.close(ok));
  await encerrarBanco();
});

test('senha errada não entra; sem sessão a API responde 401', async () => {
  assert.equal((await chamar('/api/entrar', { metodo: 'POST', corpo: { conta: contas.a, senha: 'errada' } })).status, 401);
  assert.equal((await chamar('/api/operacoes')).status, 401);
});

test('fluxo de uma campanha, do arquivo à entrega', async () => {
  const cookie = await entrar(contas.a);
  assert.ok(cookie, 'devia receber o cookie de sessão');
  const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: 'Vinhos teste' } })).dados;

  const csv = [
    'nome;documento;local;complemento;posicao;pontos;origem',
    'Ana Um;111/PB;Clínica Norte :: Sala 2 | Hospital Sul;;1;900;Mantido',
    'Bruno Dois;222/PB;Clínica Norte;3º andar;2;800;Mantido',
    'Carla Três;333/PB;Hospital Sul;;3;700;Mantido',
    'Davi Quatro;444/PB;;;4;600;Novo',
    'Ana Um;111/PB;Clínica Norte;;1;900;Mantido',
  ].join('\n');
  const imp = (await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv } })).dados;
  assert.deepEqual({ entregas: imp.entregas, ja: imp.ja_estavam, novos: imp.destinatarios_novos, locais: imp.locais_novos, sem: imp.sem_local }, { entregas: 4, ja: 1, novos: 4, locais: 2, sem: 1 });

  let resumo = (await chamar(`/api/operacoes/${op.id}/resumo`, { cookie })).dados.entregas;
  assert.deepEqual({ total: resumo.total, sem_local: resumo.sem_local, a_confirmar: resumo.a_confirmar, prontas: resumo.prontas }, { total: 4, sem_local: 1, a_confirmar: 3, prontas: 0 });

  // locais: coordenadas e ponto de partida
  let locais = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados;
  const norte = locais.find((l) => l.nome === 'Clínica Norte'), sul = locais.find((l) => l.nome === 'Hospital Sul');
  assert.equal(norte.pendentes, 2);
  await chamar(`/api/locais/${norte.id}`, { metodo: 'PATCH', cookie, corpo: { lat: -7.21, lng: -35.88 } });
  await chamar(`/api/locais/${sul.id}`, { metodo: 'PATCH', cookie, corpo: { lat: -7.24, lng: -35.9 } });
  await chamar('/api/locais', { metodo: 'POST', cookie, corpo: { nome: 'Base', lat: -7.22, lng: -35.89, partida: true } });
  assert.equal((await chamar(`/api/locais/${norte.id}`, { metodo: 'PATCH', cookie, corpo: { lat: 200, lng: 0 } })).status, 400);

  // com ponto no mapa as entregas já estão prontas: endereço não conferido não trava a rota (quem confere é a entrega)
  resumo = (await chamar(`/api/operacoes/${op.id}/resumo`, { cookie })).dados.entregas;
  assert.deepEqual({ a_confirmar: resumo.a_confirmar, prontas: resumo.prontas }, { a_confirmar: 3, prontas: 3 });
  assert.deepEqual((await chamar(`/api/operacoes/${op.id}/entregas?pendencia=pronta`, { cookie })).dados.map((e) => e.nome).sort(), ['Ana Um', 'Bruno Dois', 'Carla Três']);
  assert.equal((await chamar(`/api/operacoes/${op.id}/rotas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-10', local_ids: [] } })).status, 400);

  // confirmar o prédio inteiro continua existindo, como informação
  assert.equal((await chamar(`/api/locais/${norte.id}/confirmar`, { metodo: 'POST', cookie, corpo: { operacao_id: op.id } })).dados.confirmados, 2);
  const ent = (await chamar('/api/entregadores', { metodo: 'POST', cookie, corpo: { nome: 'João Entregador' } })).dados;
  // a rota leva só a Clínica Norte; a Carla, do Hospital Sul, fica esperando
  const rota = (await chamar(`/api/operacoes/${op.id}/rotas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-10', local_ids: [norte.id], entregador_id: ent.id } })).dados;
  assert.deepEqual({ entregas: rota.entregas, paradas: rota.paradas }, { entregas: 2, paradas: 1 });
  assert.ok(rota.km > 0);

  // link do entregador
  const link = (await chamar(`/api/rotas/${rota.id}/link`, { metodo: 'POST', cookie })).dados.link;
  const codigo = link.split('/e/')[1];
  const vista = (await chamar(`/api/e/${codigo}`)).dados;
  assert.equal(vista.estado, 'liberada');
  assert.equal(vista.paradas[0].entregas.length, 2);
  const [ana, bruno] = ['Ana Um', 'Bruno Dois'].map((n) => vista.paradas[0].entregas.find((e) => e.nome === n));
  assert.equal(ana.complemento, 'Sala 2');

  // ao vivo: o painel ouve os avisos da conta; a conexão de avisos responde e fica aberta
  const contaId = (await dono.query('SELECT id FROM despacho.contas WHERE slug = $1', [contas.a])).rows[0].id;
  const avisos = [];
  const pararDeOuvir = assinar(contaId, (ev) => avisos.push(ev));
  const corte = new AbortController();
  const fluxo = await fetch(`${base}/api/ao-vivo`, { headers: { Cookie: cookie }, signal: corte.signal });
  assert.equal(fluxo.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  assert.equal((await fetch(`${base}/api/ao-vivo`)).status, 401);

  // posição do entregador: vale com a rota liberada, aparece no painel e avisa quem está olhando
  assert.equal((await chamar(`/api/e/${codigo}/posicao`, { metodo: 'POST', corpo: { lat: 999, lng: 0 } })).status, 400);
  assert.equal((await chamar(`/api/e/${codigo}/posicao`, { metodo: 'POST', corpo: { lat: -7.215, lng: -35.885, precisao: 12.4 } })).status, 200);
  const comPosicao = (await chamar(`/api/rotas/${rota.id}`, { cookie })).dados;
  assert.deepEqual({ lat: comPosicao.posicao.lat, lng: comPosicao.posicao.lng, precisao: comPosicao.posicao.precisao }, { lat: -7.215, lng: -35.885, precisao: 12 });
  assert.ok(comPosicao.iniciada_em, 'a primeira posição marca o começo da rota');
  assert.equal((await chamar(`/api/operacoes/${op.id}/rotas/mapa`, { cookie })).dados.posicoes[0].entregador, 'João Entregador');
  assert.deepEqual(avisos.filter((a) => a.tipo === 'posicao').map((a) => [a.rota_id, a.lat]), [[rota.id, -7.215]]);
  // posição em rajada: a segunda, logo em seguida, é aceita sem gravar nem avisar
  assert.equal((await chamar(`/api/e/${codigo}/posicao`, { metodo: 'POST', corpo: { lat: -7.3, lng: -35.9 } })).dados.ignorada, true);
  assert.equal((await chamar(`/api/rotas/${rota.id}`, { cookie })).dados.posicao.lat, -7.215);

  // acompanhamento de quem recebe: link sem senha, mostra só a entrega dela
  const acomp = (await chamar(`/api/entregas/${ana.id}/acompanhamento`, { metodo: 'POST', cookie })).dados.link;
  const visto = (await chamar(`/api/a/${acomp.split('/a/')[1]}`)).dados;
  assert.deepEqual({ remetente: visto.remetente, nome: visto.nome, a_caminho: visto.a_caminho, entregador: visto.entregador, antes: visto.paradas_antes, local: visto.local },
    { remetente: contas.a, nome: 'Ana Um', a_caminho: true, entregador: 'João', antes: 0, local: 'Clínica Norte' });
  assert.equal(visto.posicao.lat, -7.215);
  assert.equal((await chamar('/api/a/codigo-que-nao-existe')).status, 404);
  assert.equal((await chamar('/saude')).dados.ok, true);

  // entregue exige quem recebeu
  assert.equal((await chamar(`/api/e/${codigo}/entregas/${ana.id}/desfecho`, { metodo: 'POST', corpo: { desfecho: 'entregue' } })).status, 400);
  // assinatura de quem recebeu: só PNG; a recusada não registra nada
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  assert.equal((await chamar(`/api/e/${codigo}/entregas/${ana.id}/desfecho`, { metodo: 'POST', corpo: { desfecho: 'entregue', recebido_por: 'Recepção', assinatura: 'data:image/jpeg;base64,/9j/' } })).status, 400);
  assert.equal((await chamar(`/api/e/${codigo}/entregas/${ana.id}/desfecho`, { metodo: 'POST', corpo: { desfecho: 'entregue', recebido_por: 'Recepção', assinatura: PNG } })).status, 200);
  // lida dentro de uma transação, para a conta escolhida aqui não valer nas conferências de isolamento abaixo
  await dono.query('BEGIN');
  await dono.query("SELECT set_config('despacho.conta_id', $1, true)", [contaId]);
  const assinada = (await dono.query('SELECT assinatura FROM despacho.entregas WHERE id = $1', [ana.id])).rows[0].assinatura;
  await dono.query('COMMIT');
  assert.ok(assinada.startsWith(`${ana.id}-assinatura-`) && assinada.endsWith('.png'), assinada);
  assert.equal((await chamar(`/arquivos/${assinada}`, { cookie })).status, 200);
  // Bruno mudou de endereço: a entrega volta sem local e o endereço fica marcado
  assert.equal((await chamar(`/api/e/${codigo}/entregas/${bruno.id}/desfecho`, { metodo: 'POST', corpo: { desfecho: 'mudou_endereco', observacao: 'foi para o Hospital Sul' } })).status, 200);
  // desfecho repetido é recusado
  assert.equal((await chamar(`/api/e/${codigo}/entregas/${ana.id}/desfecho`, { metodo: 'POST', corpo: { desfecho: 'ausente' } })).status, 409);

  // os dois registros do entregador viraram aviso, com quem fez e o que houve; o recusado não
  assert.deepEqual(avisos.filter((a) => a.tipo === 'desfecho').map((a) => [a.desfecho, a.nome, a.autor]),
    [['entregue', 'Ana Um', 'João Entregador'], ['mudou_endereco', 'Bruno Dois', 'João Entregador']]);
  pararDeOuvir();
  corte.abort();

  const depois = (await chamar(`/api/rotas/${rota.id}`, { cookie })).dados;
  assert.equal(depois.estado, 'concluida');
  // rota terminada: a posição do entregador não fica guardada, e ele não consegue mais mandar
  assert.equal(depois.posicao, null);
  // (o isolamento por conta vale até para o dono do banco: sem dizer a conta, a consulta não enxerga a rota)
  assert.equal((await dono.query('SELECT 1 FROM despacho.rotas WHERE id = $1', [rota.id])).rowCount, 0);
  await dono.query("SELECT set_config('despacho.conta_id', $1, false)", [contaId]);
  assert.equal((await dono.query('SELECT posicao_lat FROM despacho.rotas WHERE id = $1', [rota.id])).rows[0].posicao_lat, null);
  await dono.query("SELECT set_config('despacho.conta_id', '', false)");
  assert.equal((await chamar(`/api/e/${codigo}/posicao`, { metodo: 'POST', corpo: { lat: -7.2, lng: -35.9 } })).status, 409);
  assert.equal(depois.paradas[0].tentativas[0].desfecho, 'mudou_endereco');
  resumo = (await chamar(`/api/operacoes/${op.id}/resumo`, { cookie })).dados.entregas;
  assert.deepEqual({ entregues: resumo.entregues, sem_local: resumo.sem_local }, { entregues: 1, sem_local: 2 });

  const brunoDet = (await chamar(`/api/entregas/${bruno.id}`, { cookie })).dados;
  assert.equal(brunoDet.local_id, null);
  assert.equal(brunoDet.enderecos.find((e) => e.local_nome === 'Clínica Norte').estado, 'falhou');
  // painel corrige: novo local, já confirmado
  const corrigida = (await chamar(`/api/entregas/${bruno.id}`, { metodo: 'PATCH', cookie, corpo: { local_id: sul.id, complemento: 'Ala B', confirmar_endereco: true } })).dados;
  assert.equal(corrigida.endereco_estado, 'confirmado');

  // depois de entregue, quem acompanha vê quem recebeu, e a posição do entregador some
  const vistoDepois = (await chamar(`/api/a/${acomp.split('/a/')[1]}`)).dados;
  assert.deepEqual({ estado: vistoDepois.estado, recebido: vistoDepois.recebido_por, a_caminho: vistoDepois.a_caminho, posicao: vistoDepois.posicao },
    { estado: 'entregue', recebido: 'Recepção', a_caminho: false, posicao: null });

  // resultados: uma entregue de primeira, uma tentativa sem sucesso por mudança de endereço
  const res = (await chamar(`/api/operacoes/${op.id}/desempenho`, { cookie })).dados;
  assert.deepEqual({ total: res.entregas.total, entregues: res.entregas.entregues, primeira: res.entregas.de_primeira, nova: res.entregas.aguardando_nova_tentativa },
    { total: 4, entregues: 1, primeira: 1, nova: 1 });
  assert.deepEqual(res.motivos, [{ desfecho: 'mudou_endereco', vezes: 1 }]);
  assert.deepEqual(res.entregadores, [{ nome: 'João Entregador', registros: 2, entregues: 1 }]);
  assert.deepEqual({ rota: res.rotas[0].nome, registros: res.rotas[0].registros, temReal: res.rotas[0].real_s >= 0 }, { rota: 'Rota 1', registros: 2, temReal: true });

  // link antigo morre quando se gera outro
  const novoLink = (await chamar(`/api/rotas/${rota.id}/link`, { metodo: 'POST', cookie })).dados.link;
  assert.notEqual(novoLink, link);
  assert.equal((await chamar(`/api/e/${codigo}`)).status, 404);

  // campanha do ano seguinte: sem local no arquivo, vale o endereço do cadastro (e nunca o que falhou)
  const op2 = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: 'Vinhos ano seguinte' } })).dados;
  const imp2 = (await chamar(`/api/operacoes/${op2.id}/importar`, { metodo: 'POST', cookie, corpo: { csv: 'nome;documento\nAna Um;111/PB\nBruno Dois;222/PB\nEva Nova;555/PB' } })).dados;
  assert.deepEqual({ novos: imp2.destinatarios_novos, cadastro: imp2.com_endereco_do_cadastro, sem: imp2.sem_local }, { novos: 1, cadastro: 2, sem: 1 });
  const lista2 = (await chamar(`/api/operacoes/${op2.id}/entregas`, { cookie })).dados;
  assert.equal(lista2.find((e) => e.nome === 'Ana Um').local_nome, 'Clínica Norte');
  assert.equal(lista2.find((e) => e.nome === 'Bruno Dois').local_nome, 'Hospital Sul');
  assert.equal(lista2.find((e) => e.nome === 'Ana Um').endereco_estado, 'confirmado');
});

test('dividir tudo em rotas junta locais vizinhos e respeita o limite por rota', async () => {
  const cookie = await entrar(contas.a);
  const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: 'Divisão automática' } })).dados;
  // cinco locais em linha, a oeste da base; o prédio "L3" tem mais entregas que o limite
  const linhas = ['nome;documento;local'];
  const quantos = { L1: 2, L2: 1, L3: 4, L4: 1, L5: 2, 'Sem Ponto': 1 };
  let n = 0;
  for (const [local, q] of Object.entries(quantos)) for (let i = 0; i < q; i++) linhas.push(`Pessoa ${++n};div-${n};${local}`);
  await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv: linhas.join('\n') } });
  const locais = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados;
  for (const l of locais) {
    const i = Number(/^L(\d)$/.exec(l.nome)?.[1]);
    if (i) await chamar(`/api/locais/${l.id}`, { metodo: 'PATCH', cookie, corpo: { lat: -7.22, lng: -35.89 - i * 0.01 } });
    if (l.pendentes) await chamar(`/api/locais/${l.id}/confirmar`, { metodo: 'POST', cookie, corpo: { operacao_id: op.id } });
  }
  assert.equal((await chamar(`/api/operacoes/${op.id}/rotas/automaticas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-10', max_entregas: 0 } })).status, 400);
  const r = (await chamar(`/api/operacoes/${op.id}/rotas/automaticas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-10', max_entregas: 3 } })).dados;
  // L1+L2 (3), L3 sozinho (4, acima do limite), L4+L5 (3); o local sem ponto fica de fora
  assert.deepEqual(r.rotas.map((x) => [x.paradas, x.entregas]).sort(), [[1, 4], [2, 3], [2, 3]]);
  assert.deepEqual({ fora: r.entregas_fora, sem: r.locais_sem_ponto }, { fora: 1, sem: 1 });
  let resumo = (await chamar(`/api/operacoes/${op.id}/resumo`, { cookie })).dados.entregas;
  assert.deepEqual({ em_rota: resumo.em_rota, pendentes: resumo.pendentes }, { em_rota: 10, pendentes: 1 });
  // de novo, sem nada pronto com ponto: recusa em vez de criar rota vazia
  assert.equal((await chamar(`/api/operacoes/${op.id}/rotas/automaticas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-10', max_entregas: 3 } })).status, 409);

  // sem serviço de ruas a rota fica marcada como linha reta, com quilômetros estimados e sem minutos
  const sozinha = r.rotas.find((x) => x.paradas === 1), dupla = r.rotas.find((x) => x.paradas === 2);
  const det = (await chamar(`/api/rotas/${dupla.id}`, { cookie })).dados;
  assert.deepEqual({ fonte: det.trajeto_fonte, minutos: det.minutos, temKm: det.km > 0 }, { fonte: 'reta', minutos: null, temKm: true });

  // mover parada: a única parada de uma rota vai para outra; a rota de origem deixa de existir
  const l3 = (await chamar(`/api/rotas/${sozinha.id}`, { cookie })).dados.paradas[0].local_id;
  const mov = (await chamar(`/api/rotas/${sozinha.id}/paradas/${l3}/mover`, { metodo: 'POST', cookie, corpo: { rota_id: dupla.id } })).dados;
  assert.deepEqual(mov, { rota_removida: true, movidas: 4 });
  assert.equal((await chamar(`/api/rotas/${sozinha.id}`, { cookie })).status, 404);
  const depois = (await chamar(`/api/rotas/${dupla.id}`, { cookie })).dados;
  assert.equal(depois.paradas.length, 3);
  assert.deepEqual(depois.paradas.map((p) => p.ordem), [1, 2, 3]);
  // L3 fica entre os vizinhos de numeração, não no fim: entra onde menos alonga o caminho
  const nomes = depois.paradas.map((p) => p.nome);
  assert.ok(Math.abs(nomes.indexOf('L3') - nomes.indexOf(nomes.includes('L2') ? 'L2' : 'L4')) === 1, `ordem inesperada: ${nomes}`);
  // tirar da rota: as entregas voltam para a fila
  const tira = (await chamar(`/api/rotas/${dupla.id}/paradas/${l3}/mover`, { metodo: 'POST', cookie, corpo: {} })).dados;
  assert.deepEqual(tira, { rota_removida: false, movidas: 4 });
  resumo = (await chamar(`/api/operacoes/${op.id}/resumo`, { cookie })).dados.entregas;
  assert.deepEqual({ em_rota: resumo.em_rota, pendentes: resumo.pendentes }, { em_rota: 6, pendentes: 5 });
  // parada que não é da rota: recusa
  assert.equal((await chamar(`/api/rotas/${dupla.id}/paradas/${l3}/mover`, { metodo: 'POST', cookie, corpo: {} })).status, 404);
  // entregador da rota
  const ent = (await chamar('/api/entregadores', { metodo: 'POST', cookie, corpo: { nome: 'Maria Entregadora' } })).dados;
  assert.equal((await chamar(`/api/rotas/${dupla.id}`, { metodo: 'PATCH', cookie, corpo: { entregador_id: ent.id } })).dados.entregador, 'Maria Entregadora');
  assert.equal((await chamar(`/api/rotas/${dupla.id}`, { metodo: 'PATCH', cookie, corpo: { entregador_id: 99999999 } })).status, 404);

  // distribuição automática: a rota sem entregador vai para quem está com menos carga no dia
  const outra = r.rotas.find((x) => x.id !== dupla.id && x.id !== sozinha.id);
  const dist = (await chamar(`/api/operacoes/${op.id}/rotas/distribuir`, { metodo: 'POST', cookie })).dados;
  assert.equal(dist.atribuidas.length, 1);
  assert.equal(dist.atribuidas[0].rota, (await chamar(`/api/rotas/${outra.id}`, { cookie })).dados.nome);
  assert.notEqual(dist.atribuidas[0].entregador, 'Maria Entregadora', 'a Maria já tinha uma rota no dia; a livre vai para outro');
  assert.equal((await chamar(`/api/operacoes/${op.id}/rotas/distribuir`, { metodo: 'POST', cookie })).status, 409);
  // entregador desativado some da lista de escolha, mas a rota que ele já tem continua dele
  assert.equal((await chamar(`/api/entregadores/${ent.id}`, { metodo: 'PATCH', cookie, corpo: { ativo: false } })).dados.ativo, false);
  assert.ok(!(await chamar('/api/entregadores', { cookie })).dados.some((g) => g.id === ent.id));
});

test('uma conta não enxerga nada da outra', async () => {
  const [a, b] = [await entrar(contas.a), await entrar(contas.b)];
  const opsA = (await chamar('/api/operacoes', { cookie: a })).dados;
  assert.ok(opsA.length >= 2);
  assert.deepEqual((await chamar('/api/operacoes', { cookie: b })).dados, []);
  assert.equal((await chamar(`/api/operacoes/${opsA[0].id}/resumo`, { cookie: b })).status, 404);
  assert.deepEqual((await chamar(`/api/operacoes/${opsA[0].id}/entregas`, { cookie: b })).dados, []);
  const umaEntrega = (await chamar(`/api/operacoes/${opsA[0].id}/entregas`, { cookie: a })).dados[0];
  assert.equal((await chamar(`/api/entregas/${umaEntrega.id}`, { cookie: b })).status, 404);
  assert.equal((await chamar(`/api/entregas/${umaEntrega.id}`, { metodo: 'PATCH', cookie: b, corpo: { observacao: 'invasão' } })).status, 404);
});

test('API de integração cria a entrega uma vez só por referência', async () => {
  const cookie = await entrar(contas.b);
  assert.equal((await chamar('/api/v1/entregas', { metodo: 'POST', corpo: {} })).status, 401);
  const { chave } = (await chamar('/api/conta/chave-api', { metodo: 'POST', cookie })).dados;
  const pedido = { ref_externa: 'pedido-77', destinatario: { nome: 'Cliente do Restaurante', telefone: '83999990000' }, local: { nome: 'Rua das Flores, 10', lat: -7.2, lng: -35.9 }, descricao: '2 pizzas', quantidade: 2 };
  const primeira = (await chamar('/api/v1/entregas', { metodo: 'POST', chave, corpo: pedido })).dados;
  assert.equal(primeira.estado, 'pendente');
  const segunda = (await chamar('/api/v1/entregas', { metodo: 'POST', chave, corpo: pedido })).dados;
  assert.equal(segunda.id, primeira.id);
  assert.equal(segunda.repetida, true);
  assert.equal((await chamar('/api/v1/entregas/pedido-77', { chave })).dados.estado, 'pendente');
  const ops = (await chamar('/api/operacoes', { cookie })).dados;
  assert.deepEqual(ops.map((o) => [o.nome, o.tipo, o.entregas]), [['Pedidos', 'continua', 1]]);
});

test('parada com vários destinatários: registro de uma vez, posição no comprovante e planilha', async () => {
  const cookie = await entrar(contas.a);
  const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: 'Lote; teste' } })).dados;
  const csv = ['nome;documento;local', 'Lia Lote;901/PB;Prédio do Lote', 'Marcos Lote;902/PB;Prédio do Lote', 'Nina Lote;903/PB;Prédio do Lote', 'Otto Lote;904/PB;Prédio do Lote', '=Pedro Fórmula;905/PB;Casa do Lote'].join('\n');
  await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv } });
  const locais = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados;
  const predio = locais.find((l) => l.nome === 'Prédio do Lote'), casa = locais.find((l) => l.nome === 'Casa do Lote');
  await chamar(`/api/locais/${predio.id}`, { metodo: 'PATCH', cookie, corpo: { lat: -7.2, lng: -35.9 } });
  await chamar(`/api/locais/${casa.id}`, { metodo: 'PATCH', cookie, corpo: { lat: -7.21, lng: -35.91 } });
  const rota = (await chamar(`/api/operacoes/${op.id}/rotas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-11', local_ids: [predio.id, casa.id] } })).dados; // nenhum endereço conferido: sai em rota do mesmo jeito
  assert.equal(rota.entregas, 5);
  const codigo = (await chamar(`/api/rotas/${rota.id}/link`, { metodo: 'POST', cookie })).dados.link.split('/e/')[1];
  const vista = (await chamar(`/api/e/${codigo}`)).dados;
  const doPredio = vista.paradas.find((p) => p.nome === 'Prédio do Lote').entregas;
  const [lia, marcos, nina, otto] = ['Lia', 'Marcos', 'Nina', 'Otto'].map((n) => doPredio.find((e) => e.nome.startsWith(n)));
  const pedro = vista.paradas.find((p) => p.nome === 'Casa do Lote').entregas[0];

  const contaId = (await dono.query('SELECT id FROM despacho.contas WHERE slug = $1', [contas.a])).rows[0].id;
  const avisos = [];
  const parar = assinar(contaId, (ev) => avisos.push(ev));

  // entregue exige quem recebeu, também em lote; lista vazia é recusada
  assert.equal((await chamar(`/api/e/${codigo}/desfechos`, { metodo: 'POST', corpo: { entrega_ids: [lia.id, marcos.id], desfecho: 'entregue' } })).status, 400);
  assert.equal((await chamar(`/api/e/${codigo}/desfechos`, { metodo: 'POST', corpo: { entrega_ids: [], desfecho: 'ausente' } })).status, 400);
  // Otto sai antes, sozinho; depois o lote inclui o Otto de novo (reenvio) e uma entrega de outra conta/rota: são ignorados
  assert.equal((await chamar(`/api/e/${codigo}/entregas/${otto.id}/desfecho`, { metodo: 'POST', corpo: { desfecho: 'ausente' } })).status, 200);
  // a 30 m do ponto do prédio (0,00027 grau de latitude)
  const lote = (await chamar(`/api/e/${codigo}/desfechos`, { metodo: 'POST', corpo: { entrega_ids: [lia.id, marcos.id, nina.id, otto.id, 999999999], desfecho: 'entregue', recebido_por: 'Portaria, Sr. Zé', lat: -7.20027, lng: -35.9, precisao: 8 } })).dados;
  assert.deepEqual({ registradas: lote.registradas, ignoradas: lote.ignoradas }, { registradas: 3, ignoradas: 2 });
  // um aviso só para as três, e não três
  assert.deepEqual(avisos.filter((a) => a.tipo === 'desfecho' && a.quantas).map((a) => [a.desfecho, a.nome, a.quantas]), [['entregue', '3 entregas em Prédio do Lote', 3]]);
  parar();

  const liaDet = (await chamar(`/api/entregas/${lia.id}`, { cookie })).dados;
  assert.deepEqual({ estado: liaDet.estado, recebido: liaDet.recebido_por }, { estado: 'entregue', recebido: 'Portaria, Sr. Zé' });
  const ev = liaDet.eventos.find((v) => v.tipo === 'desfecho').detalhe;
  assert.ok(ev.distancia_m >= 28 && ev.distancia_m <= 32, `distância do registro ao local: ${ev.distancia_m} m`);
  assert.equal(ev.posicao.precisao, 8);
  // sem posição no registro, o histórico não inventa distância
  assert.equal((await chamar(`/api/entregas/${otto.id}`, { cookie })).dados.eventos[0].detalhe.distancia_m, undefined);

  // a rota só fecha quando a última entrega é registrada
  assert.equal((await chamar(`/api/rotas/${rota.id}`, { cookie })).dados.estado, 'liberada');
  assert.equal((await chamar(`/api/e/${codigo}/desfechos`, { metodo: 'POST', corpo: { entrega_ids: [pedro.id], desfecho: 'local_fechado' } })).dados.registradas, 1);
  assert.equal((await chamar(`/api/rotas/${rota.id}`, { cookie })).dados.estado, 'concluida');

  // planilha: abre no Excel (marca de UTF-8, ponto e vírgula), uma linha por entrega, sem fórmula vinda de nome
  const r = await fetch(`${base}/api/operacoes/${op.id}/planilha`, { headers: { Cookie: cookie } });
  assert.equal(r.headers.get('content-type'), 'text/csv; charset=utf-8');
  assert.equal(r.headers.get('content-disposition'), 'attachment; filename="lote-teste.csv"');
  const bytes = Buffer.from(await r.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const linhas = bytes.toString('utf8').slice(1).trim().split('\r\n').map((l) => l.split(';'));
  assert.equal(linhas.length, 6);
  const col = (nome) => linhas[0].indexOf(nome);
  const linhaDe = (n) => linhas.find((l) => l[col('Nome')].includes(n));
  assert.deepEqual([linhaDe('Lia')[col('Situação')], linhaDe('Lia')[col('Recebido por')], linhaDe('Lia')[col('Rota')], linhaDe('Lia')[col('Dia da rota')]], ['Entregue', 'Portaria, Sr. Zé', 'Rota 1', '11/12/2026']);
  assert.match(linhaDe('Lia')[col('Entregue em')], /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
  assert.ok(Number(linhaDe('Lia')[col('Distância do local (m)')]) >= 28);
  // Otto voltou para a fila; o endereço dele nunca foi confirmado (a rota foi montada incluindo os a confirmar)
  assert.deepEqual([linhaDe('Otto')[col('Situação')], linhaDe('Otto')[col('Última tentativa')], linhaDe('Otto')[col('Tentativas')]], ['Endereço a confirmar', 'Ausente', '1']);
  assert.equal(linhaDe('Pedro')[col('Nome')], "'=Pedro Fórmula");
  assert.equal((await fetch(`${base}/api/operacoes/${op.id}/planilha`)).status, 401);

  // baixar por situação: o menu conta cada recorte e a planilha traz só aquele recorte, com o nome no arquivo
  const sit = Object.fromEntries((await chamar(`/api/operacoes/${op.id}/situacoes`, { cookie })).dados.map((x) => [x.id, x.total]));
  assert.equal(sit.todas, 5);
  assert.equal(sit.entregues + sit.faltam + sit.nao_entregues + sit.canceladas, sit.todas);
  const so = await fetch(`${base}/api/operacoes/${op.id}/planilha?situacao=entregues`, { headers: { Cookie: cookie } });
  assert.equal(so.headers.get('content-disposition'), 'attachment; filename="lote-teste-entregues.csv"');
  const soLinhas = (await so.text()).slice(1).trim().split('\r\n');
  assert.equal(soLinhas.length - 1, sit.entregues);
  assert.ok(soLinhas.slice(1).every((l) => l.split(';')[linhas[0].indexOf('Situação')] === 'Entregue'));
  const tent = (await (await fetch(`${base}/api/operacoes/${op.id}/planilha?situacao=tentativa`, { headers: { Cookie: cookie } })).text()).slice(1).trim().split('\r\n');
  assert.ok(tent.slice(1).some((l) => l.includes('Otto')));
  assert.equal((await fetch(`${base}/api/operacoes/${op.id}/planilha?situacao=xyz`, { headers: { Cookie: cookie } })).status, 400);
});

test('horário de recebimento: valida, entra na ordem das paradas e aparece na previsão', async () => {
  const cookie = await entrar(contas.a);
  const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: 'Horários' } })).dados;
  await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv: 'nome;documento;local\nHugo Hora;801/PB;Perto da Base\nIvo Hora;802/PB;Meio do Caminho\nJoana Hora;803/PB;Longe da Base' } });
  const locais = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados;
  const [perto, meio, longe] = ['Perto da Base', 'Meio do Caminho', 'Longe da Base'].map((n) => locais.find((l) => l.nome === n));
  // a Base (partida, criada no primeiro teste) fica em -7.22, -35.89; os três locais seguem em linha para o leste
  for (const [l, lng] of [[perto, -35.88], [meio, -35.87], [longe, -35.86]]) await chamar(`/api/locais/${l.id}`, { metodo: 'PATCH', cookie, corpo: { lat: -7.22, lng } });

  // horário inválido é recusado: fim antes do começo, períodos sobrepostos, mais de dois períodos
  for (const horarios of [[[600, 500]], [[480, 720], [700, 900]], [[1, 2], [3, 4], [5, 6]], 'manhã'])
    assert.equal((await chamar(`/api/locais/${longe.id}`, { metodo: 'PATCH', cookie, corpo: { horarios } })).status, 400, JSON.stringify(horarios));
  // o mais distante só recebe das 08:00 às 08:12; os períodos são guardados em ordem
  await chamar(`/api/locais/${longe.id}`, { metodo: 'PATCH', cookie, corpo: { horarios: [[480, 492]] } });
  await chamar(`/api/locais/${meio.id}`, { metodo: 'PATCH', cookie, corpo: { horarios: [[840, 1080], [480, 720]] } });
  const salvos = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados;
  assert.deepEqual(salvos.find((l) => l.id === meio.id).horarios, [[480, 720], [840, 1080]]);
  // lista vazia tira o horário; editar outro campo não mexe nele
  await chamar(`/api/locais/${meio.id}`, { metodo: 'PATCH', cookie, corpo: { horarios: [] } });
  await chamar(`/api/locais/${longe.id}`, { metodo: 'PATCH', cookie, corpo: { observacao: 'portaria' } });
  assert.deepEqual((await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados.filter((l) => [meio.id, longe.id].includes(l.id)).map((l) => l.horarios).sort(), [[], [[480, 492]]]);

  // saindo às 08:00, o distante vai primeiro: em qualquer ordem que passe antes por outro local ele é alcançado
  // depois das 08:12 (cada trecho leva uns 3,6 min e cada parada, 4 min)
  const nova = (await chamar(`/api/operacoes/${op.id}/rotas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-12', saida_min: 480, local_ids: [perto.id, meio.id, longe.id], incluir_a_confirmar: true } })).dados;
  let rota = (await chamar(`/api/rotas/${nova.id}`, { cookie })).dados;
  assert.deepEqual(rota.paradas.map((p) => p.nome), ['Longe da Base', 'Meio do Caminho', 'Perto da Base']);
  assert.deepEqual({ saida: rota.saida_min, aoVivo: rota.ao_vivo, horarios: rota.paradas[0].horarios, fora: rota.paradas.some((p) => p.fora_do_horario) }, { saida: 480, aoVivo: false, horarios: [[480, 492]], fora: false });
  // sem serviço de ruas a previsão é estimada: cerca de 3,3 km a 25 km/h com o fator de rua dá uns 11 minutos
  assert.ok(rota.paradas[0].chegada_min >= 488 && rota.paradas[0].chegada_min <= 493, `chegada na primeira parada: ${rota.paradas[0].chegada_min}`);
  assert.ok(rota.termino_min > rota.paradas[2].chegada_min && rota.paradas[2].chegada_min > rota.paradas[1].chegada_min);

  // saída às 07:00: o distante é alcançado antes de abrir e a previsão mostra a espera
  rota = (await chamar(`/api/rotas/${nova.id}`, { metodo: 'PATCH', cookie, corpo: { saida_min: 420 } })).dados;
  assert.ok(rota.paradas[0].espera_s > 2400 && !rota.paradas[0].fora_do_horario, `espera: ${rota.paradas[0].espera_s}`);
  // refazendo a ordem com a saída nova, ele volta para o fim: os outros dois são feitos enquanto ele não abre
  rota = (await chamar(`/api/rotas/${nova.id}`, { metodo: 'PATCH', cookie, corpo: { otimizar: true } })).dados;
  assert.equal(rota.paradas.at(-1).nome, 'Longe da Base');
  assert.equal((await chamar(`/api/rotas/${nova.id}`, { metodo: 'PATCH', cookie, corpo: { saida_min: 2000 } })).status, 400);

  // horário que a rota não alcança: a parada sai marcada, e o entregador vê o mesmo aviso
  await chamar(`/api/locais/${perto.id}`, { metodo: 'PATCH', cookie, corpo: { horarios: [[300, 360]] } });
  rota = (await chamar(`/api/rotas/${nova.id}`, { metodo: 'PATCH', cookie, corpo: { otimizar: true } })).dados;
  assert.deepEqual(rota.paradas.filter((p) => p.fora_do_horario).map((p) => p.nome), ['Perto da Base']);
  const codigo = (await chamar(`/api/rotas/${nova.id}/link`, { metodo: 'POST', cookie })).dados.link.split('/e/')[1];
  const vista = (await chamar(`/api/e/${codigo}`)).dados;
  assert.equal(vista.paradas.find((p) => p.nome === 'Perto da Base').fora_do_horario, true);
  // liberada para um dia que ainda não chegou: a previsão continua contando da hora de saída, não de agora
  assert.equal(vista.ao_vivo, false);

  // divisão automática: a ordem pronta pelo menor caminho é refeita pelo relógio quando há horário
  await chamar(`/api/rotas/${nova.id}`, { metodo: 'DELETE', cookie });
  await chamar(`/api/locais/${perto.id}`, { metodo: 'PATCH', cookie, corpo: { horarios: [] } });
  const div = (await chamar(`/api/operacoes/${op.id}/rotas/automaticas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-12', saida_min: 480, max_entregas: 10, incluir_a_confirmar: true } })).dados;
  assert.equal(div.rotas.length, 1);
  assert.equal((await chamar(`/api/rotas/${div.rotas[0].id}`, { cookie })).dados.paradas[0].nome, 'Longe da Base');
});

test('acompanhamento do dia: rota na rua hoje mostra o atraso contra o plano; de outro dia, não', async () => {
  const cookie = await entrar(contas.a);
  const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: 'Dia de entrega' } })).dados;
  await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv: 'nome;documento;local\nKarla Dia;701/PB;Local do Dia\nLeo Dia;702/PB;Outro Local do Dia' } });
  const locais = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados;
  const [um, outro] = ['Local do Dia', 'Outro Local do Dia'].map((n) => locais.find((l) => l.nome === n));
  await chamar(`/api/locais/${um.id}`, { metodo: 'PATCH', cookie, corpo: { lat: -7.22, lng: -35.88 } });
  await chamar(`/api/locais/${outro.id}`, { metodo: 'PATCH', cookie, corpo: { lat: -7.22, lng: -35.87, horarios: [[0, 1]] } });

  // hoje e a hora de agora no fuso da operação (o mesmo padrão do servidor)
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  const hoje = `${p.year}-${p.month}-${p.day}`, agoraMin = Number(p.hour) * 60 + Number(p.minute);
  const saida = Math.max(0, agoraMin - 180);

  const hojeRota = (await chamar(`/api/operacoes/${op.id}/rotas`, { metodo: 'POST', cookie, corpo: { dia: hoje, saida_min: saida, local_ids: [um.id], incluir_a_confirmar: true } })).dados;
  const amanha = (await chamar(`/api/operacoes/${op.id}/rotas`, { metodo: 'POST', cookie, corpo: { dia: '2099-01-01', saida_min: 480, local_ids: [outro.id], incluir_a_confirmar: true } })).dados;
  const lista = async () => Object.fromEntries((await chamar(`/api/operacoes/${op.id}/rotas`, { cookie })).dados.map((r) => [r.id, r]));

  // ainda montando: não há atraso; a de outro dia já acusa a parada que só recebe à meia-noite
  let rotas = await lista();
  assert.deepEqual({ aoVivo: rotas[hojeRota.id].ao_vivo, atraso: rotas[hojeRota.id].atraso_min, fora: rotas[hojeRota.id].fora_do_horario }, { aoVivo: false, atraso: null, fora: 0 });
  assert.deepEqual({ aoVivo: rotas[amanha.id].ao_vivo, atraso: rotas[amanha.id].atraso_min, fora: rotas[amanha.id].fora_do_horario }, { aoVivo: false, atraso: null, fora: 1 });

  // liberadas: a de hoje passa a contar de agora, e o atraso é o quanto a saída marcada já ficou para trás
  const codigo = (await chamar(`/api/rotas/${hojeRota.id}/link`, { metodo: 'POST', cookie })).dados.link.split('/e/')[1];
  await chamar(`/api/rotas/${amanha.id}/link`, { metodo: 'POST', cookie });
  rotas = await lista();
  assert.equal(rotas[hojeRota.id].ao_vivo, true);
  assert.ok(Math.abs(rotas[hojeRota.id].atraso_min - (agoraMin - saida)) <= 2, `atraso ${rotas[hojeRota.id].atraso_min}, esperado perto de ${agoraMin - saida}`);
  assert.ok(rotas[hojeRota.id].termino_min != null);
  assert.deepEqual({ aoVivo: rotas[amanha.id].ao_vivo, atraso: rotas[amanha.id].atraso_min }, { aoVivo: false, atraso: null });

  // rota terminada sai do acompanhamento
  const vista = (await chamar(`/api/e/${codigo}`)).dados;
  await chamar(`/api/e/${codigo}/entregas/${vista.paradas[0].entregas[0].id}/desfecho`, { metodo: 'POST', corpo: { desfecho: 'entregue', recebido_por: 'Recepção' } });
  rotas = await lista();
  assert.deepEqual({ estado: rotas[hojeRota.id].estado, atraso: rotas[hojeRota.id].atraso_min, fora: rotas[hojeRota.id].fora_do_horario }, { estado: 'concluida', atraso: null, fora: 0 });
});

test('rota fixa: deixar para depois manda a parada para o fim e entregar fora da ordem não muda a ordem', async () => {
  const cookie = await entrar(contas.a);
  const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: 'Fora de ordem' } })).dados;
  const nomes = ['Ponto A', 'Ponto B', 'Ponto C', 'Ponto D'];
  await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv: ['nome;documento;local', ...nomes.map((n, i) => `Pessoa ${n};60${i}/PB;${n}`)].join('\n') } });
  const locais = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados;
  const [a, b, c, d] = nomes.map((n) => locais.find((l) => l.nome === n));
  // em linha para o leste da Base (-35.89): A é o mais perto, D o mais longe
  for (const [l, lng] of [[a, -35.88], [b, -35.87], [c, -35.86], [d, -35.85]]) await chamar(`/api/locais/${l.id}`, { metodo: 'PATCH', cookie, corpo: { lat: -7.22, lng } });
  const rota = (await chamar(`/api/operacoes/${op.id}/rotas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-13', local_ids: [a.id, b.id, c.id, d.id], incluir_a_confirmar: true } })).dados;
  const codigo = (await chamar(`/api/rotas/${rota.id}/link`, { metodo: 'POST', cookie })).dados.link.split('/e/')[1];
  const ordem = async () => (await chamar(`/api/e/${codigo}`)).dados.paradas.map((p) => p.nome.slice(-1) + (p.adiada ? '*' : '')).join('');
  const entregaDe = async (nome) => (await chamar(`/api/e/${codigo}`)).dados.paradas.find((p) => p.nome === nome).entregas[0].id;
  assert.equal(await ordem(), 'ABCD');

  const contaId = (await dono.query('SELECT id FROM despacho.contas WHERE slug = $1', [contas.a])).rows[0].id;
  const avisos = [];
  const parar = assinar(contaId, (ev) => avisos.push(ev));

  // chegou no A e estava fechado: deixa para depois. Ele vai para o fim e fica marcado; o resto segue na ordem
  assert.equal((await chamar(`/api/e/${codigo}/paradas/${a.id}/adiar`, { metodo: 'POST' })).status, 200);
  assert.equal(await ordem(), 'BCDA*');
  assert.deepEqual(avisos.filter((x) => x.tipo === 'adiada').map((x) => x.nome), ['Ponto A']);
  assert.equal((await chamar(`/api/e/${codigo}/paradas/999999/adiar`, { metodo: 'POST' })).status, 404);

  // registro na parada da vez (B) não mexe na ordem
  await chamar(`/api/e/${codigo}/entregas/${await entregaDe('Ponto B')}/desfecho`, { metodo: 'POST', corpo: { desfecho: 'entregue', recebido_por: 'Recepção' } });
  assert.equal(await ordem(), 'BCDA*');

  // pula o C e faz o D: a ordem continua a da central (rota fixa); o C segue sendo a parada da vez
  await chamar(`/api/e/${codigo}/desfechos`, { metodo: 'POST', corpo: { entrega_ids: [await entregaDe('Ponto D')], desfecho: 'entregue', recebido_por: 'Portaria' } });
  assert.equal(await ordem(), 'BCDA*');

  // "Menor caminho" pedido no painel, com a rota em andamento: aí sim reordena o que falta; o adiado continua no fim
  await chamar(`/api/rotas/${rota.id}`, { metodo: 'PATCH', cookie, corpo: { otimizar: true } });
  assert.equal(await ordem(), 'BDCA*');

  // a posição do entregador, quando é recente, manda mais que a última parada feita: ele está ao lado do A, mas o
  // A segue por último porque foi deixado para depois; sem outra parada para fazer antes, não há o que adiar
  await chamar(`/api/e/${codigo}/posicao`, { metodo: 'POST', corpo: { lat: -7.22, lng: -35.881, precisao: 10 } });
  await chamar(`/api/rotas/${rota.id}`, { metodo: 'PATCH', cookie, corpo: { otimizar: true } });
  assert.equal(await ordem(), 'BDCA*');
  await chamar(`/api/e/${codigo}/entregas/${await entregaDe('Ponto C')}/desfecho`, { metodo: 'POST', corpo: { desfecho: 'entregue', recebido_por: 'Recepção' } });
  assert.equal((await chamar(`/api/e/${codigo}/paradas/${a.id}/adiar`, { metodo: 'POST' })).status, 409);
  // a previsão da parada que sobrou continua existindo depois de tudo isso
  const fim = (await chamar(`/api/e/${codigo}`)).dados;
  assert.ok(fim.paradas.at(-1).previsao_s != null && fim.paradas.at(-1).adiada);
  // parada concluída não pode ser adiada
  assert.equal((await chamar(`/api/e/${codigo}/paradas/${b.id}/adiar`, { metodo: 'POST' })).status, 409);
  parar();
});

test('mudou de endereço: a entrega segue sozinha para o lugar novo (parada da rota, outra rota, parada nova ou fila)', async () => {
  const cookie = await entrar(contas.a);
  const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: 'Mudanças' } })).dados;
  const nomes = ['Consultorio A', 'Consultorio B', 'Consultorio C', 'Consultorio D', 'Consultorio E'];
  await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv: ['nome;documento;local',
    'Medico Um;9701/PB;Consultorio A', 'Medico Dois;9702/PB;Consultorio A', 'Medico Tres;9703/PB;Consultorio A', 'Medico Quatro;9704/PB;Consultorio B',
    'Medico Cinco;9705/PB;Consultorio C', 'Medico Seis;9706/PB;Consultorio D', 'Medico Sete;9707/PB;Consultorio E'].join('\n') } });
  const locais = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados;
  const [a, b, c, d, e] = nomes.map((n) => locais.find((l) => l.nome === n));
  for (const [l, lng] of [[a, -35.88], [b, -35.87], [c, -35.86], [d, -35.85], [e, -35.84]]) await chamar(`/api/locais/${l.id}`, { metodo: 'PATCH', cookie, corpo: { lat: -7.22, lng } });
  // rota 1: A, B e C; rota 2: D. O E fica fora de rota.
  const rota1 = (await chamar(`/api/operacoes/${op.id}/rotas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-14', local_ids: [a.id, b.id, c.id], incluir_a_confirmar: true } })).dados;
  const rota2 = (await chamar(`/api/operacoes/${op.id}/rotas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-14', local_ids: [d.id], incluir_a_confirmar: true } })).dados;
  const codigo = (await chamar(`/api/rotas/${rota1.id}/link`, { metodo: 'POST', cookie })).dados.link.split('/e/')[1];
  const vista = async () => (await chamar(`/api/e/${codigo}`)).dados;
  const idDe = async (nome) => (await vista()).paradas.flatMap((p) => p.entregas).find((x) => x.nome === nome).id;
  const mudar = async (nome, corpo) => (await chamar(`/api/e/${codigo}/entregas/${await idDe(nome)}/desfecho`, { metodo: 'POST', corpo: { desfecho: 'mudou_endereco', ...corpo } }));

  // sugestões: buscar "consultorio c" acha o C e diz que ele já é parada desta rota
  const sug = (await chamar(`/api/e/${codigo}/entregas/${await idDe('Medico Um')}/destinos?busca=consultorio%20c`)).dados;
  assert.ok(sug.some((l) => l.id === c.id && l.nesta_rota));

  // 1. mudou do A para o C, que está mais adiante nesta rota: a entrega passa para a parada do C
  let r = (await mudar('Medico Um', { novo_local_id: c.id })).dados;
  assert.equal(r.mudanca.destino, 'parada');
  assert.deepEqual((await vista()).paradas.find((p) => p.local_id === c.id).entregas.map((x) => x.nome).sort(), ['Medico Cinco', 'Medico Um']);

  // 2. mudou do A para o D, que está na rota 2: a entrega vai para a rota 2
  r = (await mudar('Medico Dois', { novo_local: 'Consultorio D' })).dados;
  assert.deepEqual([r.mudanca.destino, r.mudanca.rota_id], ['outra_rota', rota2.id]);
  const r2 = (await chamar(`/api/rotas/${rota2.id}`, { cookie })).dados;
  assert.deepEqual(r2.paradas[0].entregas.map((x) => x.nome).sort(), ['Medico Dois', 'Medico Seis']);

  // 3. mudou para o E, fora de rota, com ponto no mapa: vira parada nova desta rota
  r = (await mudar('Medico Tres', { novo_local_id: e.id, incluir: true })).dados;
  assert.equal(r.mudanca.destino, 'nova_parada');
  assert.ok((await vista()).paradas.some((p) => p.local_id === e.id && p.entregas.some((x) => x.nome === 'Medico Tres' && x.estado === 'em_rota')));
  // encaixada entre as que faltam (o E fica a leste do C, então entra depois dele), sem mexer na ordem das outras
  assert.deepEqual((await vista()).paradas.map((p) => p.local_id), [a.id, b.id, c.id, e.id]);

  // 4. deixar para outra rota, num endereço escrito na hora: fica na fila, já com o local novo
  r = (await mudar('Medico Quatro', { novo_local: 'Rua Nova, 123', incluir: false })).dados;
  assert.equal(r.mudanca.destino, 'fila');
  const fila = (await chamar(`/api/operacoes/${op.id}/entregas`, { cookie })).dados.find((x) => x.nome === 'Medico Quatro');
  assert.deepEqual([fila.estado, fila.local_nome], ['pendente', 'Rua Nova, 123']);

  // voltar para a separação: a rota sai da rua, o link avulso para de abrir e não conta atraso; libera de novo depois
  const volta = (await chamar(`/api/rotas/${rota1.id}`, { metodo: 'PATCH', cookie, corpo: { estado: 'montando' } })).dados;
  assert.equal(volta.estado, 'montando');
  assert.equal((await chamar(`/api/e/${codigo}`)).status, 404);
  assert.ok(volta.paradas.some((p) => p.entregas.some((x) => x.estado === 'em_rota')), 'as entregas continuam na rota');
  assert.equal((await chamar(`/api/rotas/${rota1.id}`, { metodo: 'PATCH', cookie, corpo: { estado: 'montando' } })).status, 409);
  assert.equal((await chamar(`/api/rotas/${rota1.id}`, { metodo: 'PATCH', cookie, corpo: { estado: 'liberada' } })).dados.estado, 'liberada');
});

test('rota da equipe: aparece no aplicativo de todos e cada entrega conta para quem registrou', async () => {
  const cookie = await entrar(contas.a);
  const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: 'Equipe' } })).dados;
  await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv: 'nome;documento;local\nAna Equipe;9801/PB;Local Equipe\nBia Equipe;9802/PB;Local Equipe' } });
  const local = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados.find((l) => l.nome === 'Local Equipe');
  const [joao, lia] = await Promise.all(['Joao Equipe', 'Lia Equipe'].map(async (nome) => (await chamar('/api/entregadores', { metodo: 'POST', cookie, corpo: { nome } })).dados));
  const rota = (await chamar(`/api/operacoes/${op.id}/rotas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-14', local_ids: [local.id], entregador_id: 'equipe', incluir_a_confirmar: true } })).dados;
  let r = (await chamar(`/api/rotas/${rota.id}`, { cookie })).dados;
  assert.deepEqual([r.equipe, r.entregador], [true, 'Toda a equipe']);
  // distribuir não mexe nela
  assert.equal((await chamar(`/api/operacoes/${op.id}/rotas/distribuir`, { metodo: 'POST', cookie })).status, 409);
  await chamar(`/api/rotas/${rota.id}`, { metodo: 'PATCH', cookie, corpo: { estado: 'liberada' } });
  const app = async (g) => (await chamar(`/api/entregadores/${g.id}/link`, { metodo: 'POST', cookie, corpo: {} })).dados.link.split('/m/')[1];
  const [cj, cl] = [await app(joao), await app(lia)];
  for (const c of [cj, cl]) assert.ok((await chamar(`/api/m/${c}`)).dados.rotas.some((x) => x.id === rota.id), 'aparece para todos');
  const ids = (await chamar(`/api/e/g.${cj}.${rota.id}`)).dados.paradas[0].entregas.map((e) => e.id);
  await chamar(`/api/e/g.${cj}.${rota.id}/entregas/${ids[0]}/desfecho`, { metodo: 'POST', corpo: { desfecho: 'entregue', recebido_por: 'Recepção' } });
  await chamar(`/api/e/g.${cl}.${rota.id}/entregas/${ids[1]}/desfecho`, { metodo: 'POST', corpo: { desfecho: 'entregue', recebido_por: 'Recepção' } });
  const des = (await chamar(`/api/operacoes/${op.id}/desempenho`, { cookie })).dados;
  assert.deepEqual(des.entregadores.map((x) => [x.nome, Number(x.entregues)]).sort(), [['Joao Equipe', 1], ['Lia Equipe', 1]]);
  // de volta a um entregador só: some do aplicativo do outro
  await chamar(`/api/rotas/${rota.id}`, { metodo: 'PATCH', cookie, corpo: { entregador_id: joao.id } });
  r = (await chamar(`/api/rotas/${rota.id}`, { cookie })).dados;
  assert.deepEqual([r.equipe, r.entregador], [false, 'Joao Equipe']);
  assert.equal((await chamar(`/api/e/g.${cl}.${rota.id}`)).status, 404);
});

test('remover da lista: a entrega some de vez, a parada vazia sai da rota e a rota vazia deixa de existir', async () => {
  const cookie = await entrar(contas.a);
  const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: 'Remover' } })).dados;
  await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv: 'nome;documento;local\nAna Remover;9901/PB;Local Rem 1\nBia Remover;9902/PB;Local Rem 2\nCaio Remover;9903/PB;' } });
  await chamar(`/api/operacoes/${op.id}/locais`, { cookie });
  const locais = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados.filter((l) => l.nome.startsWith('Local Rem'));
  const rota = (await chamar(`/api/operacoes/${op.id}/rotas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-15', local_ids: locais.map((l) => l.id), incluir_a_confirmar: true } })).dados;
  const lista = async () => (await chamar(`/api/operacoes/${op.id}/entregas`, { cookie })).dados;
  const por = async (nome) => (await lista()).find((e) => e.nome === nome);
  // sem local, fora de rota
  assert.equal((await chamar(`/api/entregas/${(await por('Caio Remover')).id}`, { metodo: 'DELETE', cookie })).status, 200);
  assert.equal((await lista()).length, 2);
  // numa rota: a parada sai e a rota continua com a outra
  await chamar(`/api/entregas/${(await por('Ana Remover')).id}`, { metodo: 'DELETE', cookie });
  assert.equal((await chamar(`/api/rotas/${rota.id}`, { cookie })).dados.paradas.length, 1);
  // a última: a rota deixa de existir
  await chamar(`/api/entregas/${(await por('Bia Remover')).id}`, { metodo: 'DELETE', cookie });
  assert.equal((await chamar(`/api/rotas/${rota.id}`, { cookie })).status, 404);
  assert.equal((await chamar(`/api/operacoes/${op.id}/resumo`, { cookie })).dados.entregas.total, 0);
  assert.equal((await chamar('/api/entregas/999999999', { metodo: 'DELETE', cookie })).status, 404);
});

test('aplicativo do entregador: link fixo, só as rotas dele, e o acesso cai quando deve', async () => {
  const cookie = await entrar(contas.a);
  const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: 'Aplicativo' } })).dados;
  await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv: 'nome;documento;local\nRita App;501/PB;Local App Um\nSaulo App;502/PB;Local App Dois' } });
  const locais = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados;
  const [um, dois] = ['Local App Um', 'Local App Dois'].map((n) => locais.find((l) => l.nome === n));
  const [maria, pedro] = await Promise.all(['Maria Motorista', 'Pedro Motorista'].map(async (nome) => (await chamar('/api/entregadores', { metodo: 'POST', cookie, corpo: { nome } })).dados));
  const rotaDe = async (local, entregador) => (await chamar(`/api/operacoes/${op.id}/rotas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-14', local_ids: [local.id], entregador_id: entregador.id, incluir_a_confirmar: true } })).dados;
  const rMaria = await rotaDe(um, maria), rPedro = await rotaDe(dois, pedro);

  // o link é sempre o mesmo, até alguém pedir para trocar
  const pedir = async (g, corpo = {}) => (await chamar(`/api/entregadores/${g.id}/link`, { metodo: 'POST', cookie, corpo })).dados.link;
  const link = await pedir(maria);
  assert.equal(await pedir(maria), link);
  const codigo = link.split('/m/')[1];
  assert.equal((await chamar('/api/entregadores/999999/link', { metodo: 'POST', cookie, corpo: {} })).status, 404);
  assert.equal((await fetch(`${base}/m/${codigo}`)).status, 200);
  assert.equal((await (await fetch(`${base}/m/${codigo}/manifesto.webmanifest`)).json()).start_url, `/m/${codigo}`);
  // aberta pelo aplicativo, a rota instala o aplicativo (e não a rota)
  assert.equal((await (await fetch(`${base}/e/g.${codigo}.${rMaria.id}/manifesto.webmanifest`)).json()).start_url, `/m/${codigo}`);

  // rota ainda sendo montada não aparece; liberada, aparece sozinha, sem link de rota
  let app = (await chamar(`/api/m/${codigo}`)).dados;
  assert.deepEqual({ quem: app.entregador, remetente: app.remetente, rotas: app.rotas.length }, { quem: 'Maria Motorista', remetente: contas.a, rotas: 0 });
  assert.equal((await chamar(`/api/e/g.${codigo}.${rMaria.id}`)).status, 404);
  await chamar(`/api/rotas/${rMaria.id}/link`, { metodo: 'POST', cookie });
  await chamar(`/api/rotas/${rPedro.id}/link`, { metodo: 'POST', cookie });
  app = (await chamar(`/api/m/${codigo}`)).dados;
  assert.deepEqual(app.rotas.map((r) => [r.id, r.estado, r.entregas, r.faltam]), [[rMaria.id, 'liberada', 1, 1]]);

  // pela rota do aplicativo ela registra a entrega; a rota do Pedro não abre com o código dela
  const vista = (await chamar(`/api/e/g.${codigo}.${rMaria.id}`)).dados;
  assert.equal(vista.paradas[0].nome, 'Local App Um');
  assert.equal((await chamar(`/api/e/g.${codigo}.${rPedro.id}`)).status, 404);
  assert.equal((await chamar(`/api/e/g.${codigo}.${rPedro.id}/desfechos`, { metodo: 'POST', corpo: { entrega_ids: [1], desfecho: 'ausente' } })).status, 404);
  assert.equal((await chamar(`/api/e/g.${codigo}.${rMaria.id}/entregas/${vista.paradas[0].entregas[0].id}/desfecho`, { metodo: 'POST', corpo: { desfecho: 'entregue', recebido_por: 'Recepção' } })).status, 200);
  assert.deepEqual((await chamar(`/api/m/${codigo}`)).dados.rotas.map((r) => [r.estado, r.faltam]), [['concluida', 0]]);
  assert.equal((await chamar(`/api/entregas/${vista.paradas[0].entregas[0].id}`, { cookie })).dados.eventos[0].autor, 'Maria Motorista');

  // a rota do Pedro passa para a Maria: aparece no aplicativo dela na hora
  await chamar(`/api/rotas/${rPedro.id}`, { metodo: 'PATCH', cookie, corpo: { entregador_id: maria.id } });
  assert.equal((await chamar(`/api/e/g.${codigo}.${rPedro.id}`)).status, 200);

  // trocar o link derruba o anterior; tirar a entregadora da lista derruba o acesso
  const novo = await pedir(maria, { trocar: true });
  assert.notEqual(novo, link);
  assert.equal((await chamar(`/api/m/${codigo}`)).status, 404);
  assert.equal((await chamar(`/api/m/${novo.split('/m/')[1]}`)).status, 200);
  await chamar(`/api/entregadores/${maria.id}`, { metodo: 'PATCH', cookie, corpo: { ativo: false } });
  assert.equal((await chamar(`/api/m/${novo.split('/m/')[1]}`)).status, 404);
  // outra conta não usa o código de ninguém para pedir link
  assert.equal((await chamar(`/api/entregadores/${pedro.id}/link`, { metodo: 'POST', cookie: await entrar(contas.b), corpo: {} })).status, 404);
});

test('lista de endereços: importa, acha os pontos no mapa e monta as rotas sozinho', async () => {
  // serviço de busca de mentira, no formato do Nominatim: uma porta exata, uma rua, um engano a 300 km e um vazio
  const perguntas = [];
  const busca = http.createServer((req, res) => {
    const q = new URL(req.url, 'http://x').searchParams.get('q');
    perguntas.push(q);
    const achado = q.startsWith('Rua das Flores, 120') ? [{ lat: '-7.2150', lon: '-35.8800', category: 'place', addresstype: 'place', address: { house_number: '120', road: 'Rua das Flores' } }]
      : q.startsWith('Avenida Brasil,') && !/\d/.test(q) ? [{ lat: '-7.2300', lon: '-35.8700', category: 'highway', addresstype: 'road', address: { road: 'Avenida Brasil' } }]
      : q.startsWith('Rua Longe') ? [{ lat: '-9.9000', lon: '-36.5000', category: 'place', address: { house_number: '1' } }]
      : q.startsWith('Rua do Bairro') ? [{ lat: '-7.2200', lon: '-35.8800', category: 'place', addresstype: 'suburb', address: { suburb: 'Centro' } }] : [];
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(achado));
  });
  await new Promise((ok) => busca.listen(0, ok));
  process.env.DESPACHO_GEOCODER = `http://127.0.0.1:${busca.address().port}`;
  try {
    const cookie = await entrar(contas.a);
    const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: 'Pedidos do dia' } })).dados;
    const csv = ['cliente;endereço;bairro;cidade;telefone',
      'Cliente Um;Rua das Flores, 120;Centro;Campina Grande;83 99999-0001',
      'Cliente Dois;Avenida Brasil, 500;;Campina Grande;',
      'Cliente Três;Beco Inexistente, 9;;Campina Grande;',
      'Cliente Quatro;Rua Longe, 1;;Campina Grande;',
      'Cliente Cinco;Rua das Flores, 120;Centro;Campina Grande;',
      'Cliente Seis;Rua do Bairro, 7;;Campina Grande;'].join('\n');

    // plano de rotas inválido: nada é importado
    assert.equal((await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv, montar: { dia: 'amanhã', max_entregas: 10 } } })).status, 400);
    assert.equal((await chamar(`/api/operacoes/${op.id}/entregas`, { cookie })).dados.length, 0);
    assert.equal((await chamar(`/api/operacoes/${op.id}/pontos`, { cookie })).dados.estado, 'parado');

    const imp = (await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv, montar: { dia: '2026-12-15', saida_min: 600, max_entregas: 10 } } })).dados;
    // seis pedidos em cinco endereços (dois clientes no mesmo); nenhum fica "sem local"
    assert.deepEqual({ entregas: imp.entregas, locais: imp.locais_novos, sem: imp.sem_local, pelo: imp.pelo_endereco, procurando: imp.procurando }, { entregas: 6, locais: 5, sem: 0, pelo: 6, procurando: true });
    await buscasEmCurso();

    const t = (await chamar(`/api/operacoes/${op.id}/pontos`, { cookie })).dados;
    assert.deepEqual({ estado: t.estado, total: t.total, feitos: t.feitos, exatos: t.exatos, aproximados: t.aproximados, fora: [...t.nao_achados].sort() },
      { estado: 'pronto', total: 5, feitos: 5, exatos: 1, aproximados: 1, fora: ['Beco Inexistente, 9', 'Rua Longe, 1', 'Rua do Bairro, 7'].sort() });
    // três entregas em duas paradas saíram em rota; três ficaram de fora por falta de ponto
    assert.deepEqual(t.rotas, { quantas: 1, entregas: 3, fora: 3 });

    const locais = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados;
    const flores = locais.find((l) => l.nome === 'Rua das Flores, 120, Centro'), brasil = locais.find((l) => l.nome === 'Avenida Brasil, 500');
    assert.deepEqual({ lat: flores.lat, aprox: flores.ponto_aproximado, cidade: flores.cidade, endereco: flores.endereco }, { lat: -7.215, aprox: false, cidade: 'Campina Grande', endereco: 'Rua das Flores, 120, Centro' });
    assert.match(flores.nota, /busca automática/);
    assert.deepEqual({ lat: brasil.lat, aprox: brasil.ponto_aproximado }, { lat: -7.23, aprox: true });
    assert.equal(locais.find((l) => l.nome === 'Rua Longe, 1').lat, null, 'resultado a centenas de quilômetros é engano, não ponto');
    assert.equal(locais.find((l) => l.nome === 'Rua do Bairro, 7').lat, null, 'só o bairro não serve de ponto');

    // o endereço dado na lista já vale como confirmado; o telefone foi para o cadastro
    const entregas = (await chamar(`/api/operacoes/${op.id}/entregas`, { cookie })).dados;
    const um = entregas.find((e) => e.nome === 'Cliente Um');
    assert.deepEqual({ estado: um.estado, endereco: um.endereco_estado, telefone: um.telefone }, { estado: 'em_rota', endereco: 'confirmado', telefone: '83 99999-0001' });
    assert.equal(entregas.find((e) => e.nome === 'Cliente Três').estado, 'pendente');

    const rotas = (await chamar(`/api/operacoes/${op.id}/rotas`, { cookie })).dados;
    assert.deepEqual(rotas.map((r) => [r.dia, r.saida_min, r.paradas, r.entregas]), [['2026-12-15', 600, 2, 3]]);

    // para fora do sistema vai só o endereço: nenhum nome de cliente, nenhum telefone
    assert.ok(perguntas.length >= 5);
    assert.ok(perguntas.every((p) => !/Cliente|99999/.test(p)), perguntas.join(' | '));
    // a segunda tentativa, só com a rua, é o que acha a Avenida Brasil
    assert.ok(perguntas.includes('Avenida Brasil, Campina Grande'));

    // pedir a busca de novo procura só o que continua sem ponto, e não monta rota nenhuma
    assert.equal((await chamar(`/api/operacoes/${op.id}/pontos`, { metodo: 'POST', cookie })).status, 200);
    await buscasEmCurso();
    const de_novo = (await chamar(`/api/operacoes/${op.id}/pontos`, { cookie })).dados;
    assert.deepEqual({ total: de_novo.total, exatos: de_novo.exatos, rotas: de_novo.rotas }, { total: 3, exatos: 0, rotas: null });
    assert.equal((await chamar('/api/operacoes/999999/pontos', { metodo: 'POST', cookie })).status, 404);

    // com a busca desligada, a importação funciona e o painel é avisado de que não houve busca
    process.env.DESPACHO_GEOCODER = 'off';
    const op2 = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: 'Sem busca' } })).dados;
    await chamar(`/api/operacoes/${op2.id}/importar`, { metodo: 'POST', cookie, corpo: { csv: 'nome;endereco\nCliente Sete;Rua Nova, 10' } });
    await buscasEmCurso();
    const sem = (await chamar(`/api/operacoes/${op2.id}/pontos`, { cookie })).dados;
    assert.deepEqual({ estado: sem.estado, total: sem.total, fora: sem.nao_achados }, { estado: 'pronto', total: 1, fora: ['Rua Nova, 10'] });
    assert.match(sem.aviso, /desligada/);
  } finally {
    process.env.DESPACHO_GEOCODER = 'off';
    await new Promise((ok) => busca.close(ok));
  }
});

test('recomeçar a operação limpa os testes: rotas, registros e o que eles mudaram no cadastro', async () => {
  const cookie = await entrar(contas.a);
  const criar = async (nomeOp, csv) => {
    const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: nomeOp } })).dados;
    await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv } });
    const locais = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados.filter((l) => l.pendentes > 0);
    for (const [i, l] of locais.entries()) { await chamar(`/api/locais/${l.id}`, { metodo: 'PATCH', cookie, corpo: { lat: -7.21 - i / 100, lng: -35.88 } }); await chamar(`/api/locais/${l.id}/confirmar`, { metodo: 'POST', cookie, corpo: { operacao_id: op.id } }); }
    const rota = (await chamar(`/api/operacoes/${op.id}/rotas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-16', local_ids: locais.map((l) => l.id) } })).dados;
    const codigo = (await chamar(`/api/rotas/${rota.id}/link`, { metodo: 'POST', cookie })).dados.link.split('/e/')[1];
    const entregas = (await chamar(`/api/e/${codigo}`)).dados.paradas.flatMap((p) => p.entregas);
    const registrar = (nome, corpo) => chamar(`/api/e/${codigo}/entregas/${entregas.find((e) => e.nome === nome).id}/desfecho`, { metodo: 'POST', corpo });
    return { op, rota, codigo, entregas, registrar };
  };
  const teste = await criar('Ensaio Geral', 'nome;documento;local\nTeste Entregue;401/PB;Prédio do Ensaio\nTeste Mudou;402/PB;Prédio do Ensaio\nTeste Aposentou;403/PB;Casa do Ensaio');
  const outra = await criar('Operação Vizinha', 'nome;documento;local\nVizinho Entregue;404/PB;Prédio Vizinho');
  await outra.registrar('Vizinho Entregue', { desfecho: 'entregue', recebido_por: 'Portaria' });

  // dia e nome da rota mudam pelo painel
  const editada = (await chamar(`/api/rotas/${teste.rota.id}`, { metodo: 'PATCH', cookie, corpo: { dia: '2026-12-18', nome: 'Centro, manhã' } })).dados;
  assert.deepEqual({ dia: editada.dia, nome: editada.nome }, { dia: '2026-12-18', nome: 'Centro, manhã' });
  assert.equal((await chamar(`/api/rotas/${teste.rota.id}`, { metodo: 'PATCH', cookie, corpo: { dia: '18/12' } })).status, 400);

  // os três tipos de registro que mexem no cadastro
  await teste.registrar('Teste Entregue', { desfecho: 'entregue', recebido_por: 'Recepção' });
  await teste.registrar('Teste Mudou', { desfecho: 'mudou_endereco' });
  await teste.registrar('Teste Aposentou', { desfecho: 'nao_atende_mais' });
  const id = (nome) => teste.entregas.find((e) => e.nome === nome).id;
  const ver = async (nome) => (await chamar(`/api/entregas/${id(nome)}`, { cookie })).dados;
  assert.deepEqual([(await ver('Teste Mudou')).local_id, (await ver('Teste Aposentou')).situacao], [null, 'nao_atende']);

  // sem o nome da operação escrito, nada acontece
  assert.equal((await chamar(`/api/operacoes/${teste.op.id}/recomecar`, { metodo: 'POST', cookie, corpo: { nome: 'outra coisa' } })).status, 400);
  assert.equal((await ver('Teste Entregue')).estado, 'entregue');

  const r = (await chamar(`/api/operacoes/${teste.op.id}/recomecar`, { metodo: 'POST', cookie, corpo: { nome: 'ensaio geral' } })).dados;
  assert.deepEqual(r, { rotas: 1, registros: 3, enderecos: 0 });
  // tudo voltou a pendente, sem marca de tentativa, e o que os registros mudaram no cadastro foi desfeito
  for (const nome of ['Teste Entregue', 'Teste Mudou', 'Teste Aposentou']) {
    const e = await ver(nome);
    assert.deepEqual({ estado: e.estado, tentativas: e.tentativas, recebido: e.recebido_por, rota: e.rota_id, situacao: e.situacao, registros: e.eventos.filter((v) => v.tipo === 'desfecho').length },
      { estado: 'pendente', tentativas: 0, recebido: '', rota: null, situacao: 'ativo', registros: 0 }, nome);
  }
  const mudou = await ver('Teste Mudou');
  assert.equal(mudou.local_nome, 'Prédio do Ensaio');
  assert.equal(mudou.enderecos.find((x) => x.local_nome === 'Prédio do Ensaio').estado, 'herdado', 'o endereço marcado como antigo no teste volta a valer');
  assert.equal((await ver('Teste Entregue')).endereco_estado, 'confirmado', 'sem pedir, a confirmação dos endereços fica');
  assert.equal((await chamar(`/api/operacoes/${teste.op.id}/rotas`, { cookie })).dados.length, 0);
  assert.equal((await chamar(`/api/e/${teste.codigo}`)).status, 404, 'o link da rota desfeita para de funcionar');
  const resumo = (await chamar(`/api/operacoes/${teste.op.id}/resumo`, { cookie })).dados.entregas;
  assert.deepEqual({ total: resumo.total, entregues: resumo.entregues, pendentes: resumo.pendentes, sem_local: resumo.sem_local }, { total: 3, entregues: 0, pendentes: 3, sem_local: 0 });

  // com a opção, os endereços confirmados voltam para "a confirmar"
  const r2 = (await chamar(`/api/operacoes/${teste.op.id}/recomecar`, { metodo: 'POST', cookie, corpo: { nome: 'Ensaio Geral', enderecos: true } })).dados;
  assert.deepEqual({ rotas: r2.rotas, registros: r2.registros, enderecos: r2.enderecos }, { rotas: 0, registros: 0, enderecos: 2 });
  assert.equal((await chamar(`/api/operacoes/${teste.op.id}/resumo`, { cookie })).dados.entregas.a_confirmar, 3);

  // a outra operação da mesma conta não foi tocada
  const vizinho = (await chamar(`/api/entregas/${outra.entregas[0].id}`, { cookie })).dados;
  assert.deepEqual({ estado: vizinho.estado, recebido: vizinho.recebido_por }, { estado: 'entregue', recebido: 'Portaria' });
  assert.equal((await chamar(`/api/operacoes/${outra.op.id}/rotas`, { cookie })).dados.length, 1);
  assert.equal((await chamar(`/api/operacoes/${teste.op.id}/recomecar`, { metodo: 'POST', cookie: await entrar(contas.b), corpo: { nome: 'Ensaio Geral' } })).status, 404);
});

test('lista só com nomes: endereço escrito na hora vira local, favorito vira atalho para os outros', async () => {
  const cookie = await entrar(contas.b);
  const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: 'Lista crua' } })).dados;
  const imp = (await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv: 'nome\nDra. Alfa\nDr. Beta\nDr. Gama' } })).dados;
  assert.equal(imp.entregas, 3);
  await buscasEmCurso();
  const sem = (await chamar(`/api/operacoes/${op.id}/entregas?pendencia=sem_local`, { cookie })).dados;
  assert.equal(sem.length, 3);
  const [alfa, beta, gama] = ['Dra. Alfa', 'Dr. Beta', 'Dr. Gama'].map((n) => sem.find((x) => x.nome === n));

  // endereço escrito na entrega, já favoritado: o texto vira o endereço do local (a busca do ponto usa ele)
  const r = await chamar(`/api/entregas/${alfa.id}`, { metodo: 'PATCH', cookie, corpo: { local_nome: 'Rua Montevidéu, 720', complemento: 'Sala 3', favoritar: true } });
  assert.equal(r.status, 200);
  await buscasEmCurso();
  let locais = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados;
  const mont = locais.find((l) => l.nome === 'Rua Montevidéu, 720');
  assert.equal(mont.endereco, 'Rua Montevidéu, 720');
  assert.equal(mont.favorito, true);

  // o favorito serve para os próximos com um toque (local_id); nome de prédio sem número não vira endereço
  await chamar(`/api/entregas/${beta.id}`, { metodo: 'PATCH', cookie, corpo: { local_id: mont.id } });
  await chamar(`/api/entregas/${gama.id}`, { metodo: 'PATCH', cookie, corpo: { local_nome: 'Edifício Sem Número' } });
  locais = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados;
  assert.equal(locais.find((l) => l.id === mont.id).pendentes, 2);
  assert.equal(locais.find((l) => l.nome === 'Edifício Sem Número').endereco, '');

  // desfavoritar pelo local
  await chamar(`/api/locais/${mont.id}`, { metodo: 'PATCH', cookie, corpo: { favorito: false } });
  locais = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados;
  assert.equal(locais.find((l) => l.id === mont.id).favorito, false);
});

test('conta de desenvolvedor cria contas e gera senha nova; as outras não podem', async () => {
  const comum = await entrar(contas.a);
  assert.equal((await chamar('/api/dev/contas', { cookie: comum })).status, 403);
  assert.equal((await chamar('/api/dev/contas', { metodo: 'POST', cookie: comum, corpo: { slug: 'x-qualquer', nome: 'X' } })).status, 403);

  await dono.query('UPDATE despacho.contas SET desenvolvedor = true WHERE slug = $1', [contas.b]);
  const dev = await entrar(contas.b);
  assert.equal((await chamar('/api/eu', { cookie: dev })).dados.conta.desenvolvedor, true);
  const slug = `teste-c-${SUFIXO}`;
  try {
    assert.equal((await chamar('/api/dev/contas', { metodo: 'POST', cookie: dev, corpo: { slug: 'Com Espaço', nome: 'X' } })).status, 400);
    const nova = (await chamar('/api/dev/contas', { metodo: 'POST', cookie: dev, corpo: { slug, nome: 'Clínica Nova' } })).dados;
    assert.equal(nova.slug, slug);
    assert.ok(nova.senha.length >= 10);
    assert.equal((await chamar('/api/dev/contas', { metodo: 'POST', cookie: dev, corpo: { slug, nome: 'De novo' } })).status, 409);
    // a conta nova entra com a senha mostrada, não é desenvolvedora e não vê nada das outras
    const r = await chamar('/api/entrar', { metodo: 'POST', corpo: { conta: slug, senha: nova.senha } });
    assert.ok(r.cookie);
    assert.equal((await chamar('/api/eu', { cookie: r.cookie })).dados.conta.desenvolvedor, false);
    assert.deepEqual((await chamar('/api/operacoes', { cookie: r.cookie })).dados, []);
    // senha nova: a antiga para de valer
    const troca = (await chamar(`/api/dev/contas/${slug}/senha`, { metodo: 'POST', cookie: dev })).dados;
    assert.equal((await chamar('/api/entrar', { metodo: 'POST', corpo: { conta: slug, senha: nova.senha } })).status, 401);
    assert.ok((await chamar('/api/entrar', { metodo: 'POST', corpo: { conta: slug, senha: troca.senha } })).cookie);
    assert.ok((await chamar('/api/dev/contas', { cookie: dev })).dados.some((k) => k.slug === slug && k.senha_provisoria && k.ultimo_acesso_em));

    // primeiro acesso com a senha provisória: a entrada pede a troca; a senha atual é conferida
    const primeiro = await chamar('/api/entrar', { metodo: 'POST', corpo: { conta: slug, senha: troca.senha } });
    assert.equal(primeiro.dados.trocar_senha, true);
    const trocar = (corpo) => chamar('/api/conta/senha', { metodo: 'POST', cookie: primeiro.cookie, corpo });
    assert.equal((await trocar({ atual: 'errada', nova: 'minha-senha-1' })).status, 400);
    assert.equal((await trocar({ atual: troca.senha, nova: 'curta' })).status, 400);
    assert.equal((await trocar({ atual: troca.senha, nova: 'minha-senha-1' })).status, 200);
    const depois = await chamar('/api/entrar', { metodo: 'POST', corpo: { conta: slug, senha: 'minha-senha-1' } });
    assert.equal(depois.dados.trocar_senha, false);
    assert.equal((await chamar('/api/entrar', { metodo: 'POST', corpo: { conta: slug, senha: troca.senha } })).status, 401);
    // nas configurações, sempre que quiser, com a senha anterior
    assert.equal((await chamar('/api/conta/senha', { metodo: 'POST', cookie: depois.cookie, corpo: { atual: 'minha-senha-1', nova: 'minha-senha-2' } })).status, 200);
    assert.ok((await chamar('/api/entrar', { metodo: 'POST', corpo: { conta: slug, senha: 'minha-senha-2' } })).cookie);
  } finally {
    await dono.query('DELETE FROM despacho.contas WHERE slug = $1', [slug]);
  }
});

test('planilha com coordenadas exatas: o local já entra com o ponto e a busca no mapa não mexe nele', async () => {
  const cookie = await entrar(contas.a);
  const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: `Coordenadas ${SUFIXO}` } })).dados;
  // um local que já existe sem ponto recebe o ponto da planilha
  await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv: 'nome;local\nAntigo Sem Ponto;Clínica Coordenada' } });
  const op2 = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: `Coordenadas 2 ${SUFIXO}` } })).dados;
  const csv = [
    'nome;crm;local;endereco;coordenadas',
    'Médica Exata;9101;Clínica Coordenada;Rua A, 1;"-7.2201, -35.8802"',
    'Médico Mesmo Prédio;9102;Clínica Coordenada;Rua A, 1;"-7.2201, -35.8802"',
    'Médico Conflito;9103;Clínica Coordenada;Rua A, 1;"-7.2501, -35.9002"',
    'Só Ponto Um;9104;;;"-7.2300, -35.8700"',
    'Só Ponto Dois;9105;;;"-7.2300, -35.8700"',
    'Coordenada Ruim;9106;Outro Lugar;;perto da praça',
  ].join('\n');
  const r = (await chamar(`/api/operacoes/${op2.id}/importar`, { metodo: 'POST', cookie, corpo: { csv } })).dados;
  assert.equal(r.entregas, 6);
  assert.equal(r.com_ponto, 5);
  assert.deepEqual(r.coordenada_invalida, ['Coordenada Ruim']);
  assert.deepEqual(r.coordenada_conflito, ['Médico Conflito']);
  await buscasEmCurso();
  const locais = (await chamar(`/api/operacoes/${op2.id}/locais`, { cookie })).dados;
  const clinica = locais.find((l) => l.nome === 'Clínica Coordenada');
  assert.deepEqual([clinica.lat, clinica.lng, clinica.ponto_aproximado], [-7.2201, -35.8802, false]);
  const soPonto = locais.filter((l) => l.nome.startsWith('Ponto -7.23000'));
  assert.equal(soPonto.length, 1, 'quem está no mesmo ponto fica na mesma parada');
  const entregas = (await chamar(`/api/operacoes/${op2.id}/entregas?pendencia=pronta`, { cookie })).dados;
  assert.equal(entregas.length, 5, 'tudo que tem ponto já está pronto para sair');
});

test('ponto de partida avulso: na montagem, trocado depois, de volta ao de sempre e no mapa geral', async () => {
  const cookie = await entrar(contas.a);
  const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: `Partida avulsa ${SUFIXO}` } })).dados;
  const csv = ['nome;local;coordenadas', 'Perto Norte;Prédio Norte;"-7.2000, -35.8800"', 'Perto Sul;Prédio Sul;"-7.2600, -35.8800"'].join('\n');
  await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv } });
  await buscasEmCurso();
  // saindo do sul, a primeira parada é o Prédio Sul
  const sul = { nome: 'Depósito Sul', lat: -7.2700, lng: -35.8800 };
  assert.equal((await chamar(`/api/operacoes/${op.id}/rotas/automaticas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-20', max_entregas: 10, partida: { lat: 'x', lng: 2 } } })).status, 400);
  const montadas = (await chamar(`/api/operacoes/${op.id}/rotas/automaticas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-20', max_entregas: 10, partida: sul } })).dados;
  assert.equal(montadas.rotas.length, 1);
  const id = montadas.rotas[0].id;
  let r = (await chamar(`/api/rotas/${id}`, { cookie })).dados;
  assert.deepEqual([r.partida.nome, r.partida.avulsa, r.paradas[0].nome], ['Depósito Sul', true, 'Prédio Sul']);
  // trocada para o norte, a rota (sem nada entregue) é reordenada
  r = (await chamar(`/api/rotas/${id}`, { metodo: 'PATCH', cookie, corpo: { partida: { nome: 'Casa no Norte', lat: -7.1900, lng: -35.8800 } } })).dados;
  assert.deepEqual([r.partida.nome, r.paradas[0].nome], ['Casa no Norte', 'Prédio Norte']);
  const mapa = (await chamar(`/api/operacoes/${op.id}/rotas/mapa`, { cookie })).dados;
  assert.deepEqual(mapa.partidas.map((p) => [p.rota_id, p.nome]), [[id, 'Casa no Norte']]);
  // null volta para a partida de sempre da conta
  r = (await chamar(`/api/rotas/${id}`, { metodo: 'PATCH', cookie, corpo: { partida: null } })).dados;
  assert.notEqual(r.partida?.avulsa, true);
});

test('apagar a operação: pede o nome, leva entregas e rotas e, se pedido, o cadastro que só existia por ela', async () => {
  const cookie = await entrar(contas.a);
  const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: `Para apagar ${SUFIXO}` } })).dados;
  await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv: 'nome;crm;local;coordenadas' + '\n' + `Some Daqui;77${SUFIXO};Prédio Some ${SUFIXO};"-7.2100, -35.8900"` } });
  await buscasEmCurso();
  await chamar(`/api/operacoes/${op.id}/rotas/automaticas`, { metodo: 'POST', cookie, corpo: { dia: '2026-12-21', max_entregas: 10 } });
  assert.equal((await chamar(`/api/operacoes/${op.id}/apagar`, { metodo: 'POST', cookie, corpo: { nome: 'outro nome' } })).status, 400);
  const r = (await chamar(`/api/operacoes/${op.id}/apagar`, { metodo: 'POST', cookie, corpo: { nome: `para apagar ${SUFIXO}`, cadastro: true } })).dados;
  assert.deepEqual([r.entregas, r.rotas, r.destinatarios, r.locais], [1, 1, 1, 1]);
  assert.ok(!(await chamar('/api/operacoes', { cookie })).dados.some((o) => o.id === op.id));
  assert.equal((await chamar(`/api/operacoes/${op.id}/apagar`, { metodo: 'POST', cookie, corpo: { nome: 'x' } })).status, 404);
});

test('envio por e-mail: valida endereço e link, recusa sem servidor configurado e o modelo tem o botão e as marcas', async () => {
  const { previa } = await import('../src/email.js');
  const cookie = await entrar(contas.a);
  const base = `http://127.0.0.1:${servidor.address().port}`;
  assert.equal((await chamar('/api/email', { metodo: 'POST', cookie, corpo: { para: 'sem-arroba', link: `${base}/m/abc` } })).status, 400);
  assert.equal((await chamar('/api/email', { metodo: 'POST', cookie, corpo: { para: 'a@b.com', link: 'https://golpe.example/m/abc' } })).status, 400);
  assert.equal((await chamar('/api/email', { metodo: 'POST', cookie, corpo: { para: 'a@b.com', link: `${base}/qualquer` } })).status, 400);
  assert.equal((await chamar('/api/email', { metodo: 'POST', cookie, corpo: { para: 'a@b.com', modelo: 'acesso', conta: 'x', senha: 'y' } })).status, 403);
  delete process.env.SMTP_HOST;
  assert.equal((await chamar('/api/email', { metodo: 'POST', cookie, corpo: { para: 'a@b.com', link: `${base}/m/abc` } })).status, 503);
  const h = previa('acesso', { conta: 'imago', senha: 'S3nh4<x>', link: 'https://vapt.sortecnologia.com.br/entrar' });
  for (const trecho of ['Acesse aqui o sistema', 'cid:vapt', 'cid:sort', 'Sort Tecnologia', 'S3nh4&lt;x&gt;', 'https://vapt.sortecnologia.com.br/entrar']) assert.ok(h.includes(trecho), trecho);
});

test('usuários da conta: login próprio, papéis, desativação, isolamento entre contas, sessão antiga e registro de quem fez', async () => {
  const admin = await entrar(contas.a);
  // o login de sempre (sem usuário) é o principal, administrador
  const eu = (await chamar('/api/eu', { cookie: admin })).dados;
  assert.deepEqual([eu.usuario.login, eu.usuario.papel, eu.usuario.principal], [contas.a, 'administrador', true]);

  // o administrador cria uma operadora; a senha é provisória
  const julia = (await chamar('/api/usuarios', { metodo: 'POST', cookie: admin, corpo: { nome: 'Júlia Teste', login: 'julia', papel: 'operador' } })).dados;
  assert.equal(julia.conta, contas.a);
  assert.equal((await chamar('/api/usuarios', { metodo: 'POST', cookie: admin, corpo: { nome: 'Outra', login: 'julia' } })).status, 409);
  assert.equal((await chamar('/api/usuarios', { metodo: 'POST', cookie: admin, corpo: { nome: 'Inválido', login: 'Com Espaço' } })).status, 400);
  const entrada = await chamar('/api/entrar', { metodo: 'POST', corpo: { conta: contas.a, usuario: 'JULIA', senha: julia.senha } });
  assert.equal(entrada.dados.trocar_senha, true);
  const cj = entrada.cookie;
  assert.equal((await chamar('/api/conta/senha', { metodo: 'POST', cookie: cj, corpo: { atual: julia.senha, nova: 'senha-da-julia' } })).status, 200);
  const cj2 = (await chamar('/api/entrar', { metodo: 'POST', corpo: { conta: contas.a, usuario: 'julia', senha: 'senha-da-julia' } })).cookie;
  // a senha da conta (principal) não mudou
  assert.ok(await entrar(contas.a));

  // mesmos dados: o que a Júlia cria, o administrador vê
  const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie: cj2, corpo: { nome: `Da Júlia ${SUFIXO}` } })).dados;
  assert.ok((await chamar('/api/operacoes', { cookie: admin })).dados.some((o) => o.id === op.id));
  // operadora não gerencia usuários
  assert.equal((await chamar('/api/usuarios', { cookie: cj2 })).status, 403);
  assert.equal((await chamar('/api/usuarios', { metodo: 'POST', cookie: cj2, corpo: { nome: 'X', login: 'xx' } })).status, 403);

  // quem fez o quê
  const hist = (await chamar('/api/alteracoes', { cookie: admin })).dados;
  assert.ok(hist.some((a) => a.usuario === 'Júlia Teste' && a.acao === 'Criou operação' && a.detalhe.id === op.id));

  // isolamento: a conta B não enxerga nem mexe nos usuários da A
  const outra = await entrar(contas.b);
  assert.ok(!(await chamar('/api/usuarios', { cookie: outra })).dados.some((u) => u.login === 'julia'));
  assert.equal((await chamar(`/api/usuarios/${julia.id}`, { metodo: 'PATCH', cookie: outra, corpo: { ativo: false } })).status, 404);
  assert.ok(!(await chamar('/api/operacoes', { cookie: outra })).dados.some((o) => o.id === op.id));

  // o administrador não se desativa nem se rebaixa
  assert.equal((await chamar(`/api/usuarios/${(await chamar('/api/usuarios', { cookie: admin })).dados.find((u) => u.principal).id}`, { metodo: 'PATCH', cookie: admin, corpo: { ativo: false } })).status, 400);
  // senha nova para a Júlia volta a ser provisória
  const nova = (await chamar(`/api/usuarios/${julia.id}/senha`, { metodo: 'POST', cookie: admin })).dados;
  assert.equal((await chamar('/api/entrar', { metodo: 'POST', corpo: { conta: contas.a, usuario: 'julia', senha: nova.senha } })).dados.trocar_senha, true);
  // desativada, perde o acesso na hora (inclusive a sessão aberta)
  assert.equal((await chamar(`/api/usuarios/${julia.id}`, { metodo: 'PATCH', cookie: admin, corpo: { ativo: false } })).status, 200);
  assert.equal((await chamar('/api/operacoes', { cookie: cj2 })).status, 401);
  assert.equal((await chamar('/api/entrar', { metodo: 'POST', corpo: { conta: contas.a, usuario: 'julia', senha: nova.senha } })).status, 401);

  // sessão de antes dos usuários (só a conta) vale como o principal
  const contaA = (await dono.query('SELECT id FROM despacho.contas WHERE slug = $1', [contas.a])).rows[0].id;
  assert.equal((await chamar('/api/eu', { cookie: `sessao=${criarSessao(contaA)}` })).dados.usuario.principal, true);
  // a senha da conta trocada pelos caminhos antigos (desenvolvedor, criar-conta) vale para o principal
  await dono.query('UPDATE despacho.contas SET senha_hash = $1 WHERE id = $2', [hashSenha('trocada-pelo-dev'), contaA]);
  assert.ok((await chamar('/api/entrar', { metodo: 'POST', corpo: { conta: contas.a, senha: 'trocada-pelo-dev' } })).cookie);
  await dono.query('UPDATE despacho.contas SET senha_hash = $1 WHERE id = $2', [hashSenha(SENHA), contaA]);
});

test('endereço fácil: busca de endereço pelo servidor, local novo já com ponto, filtros sem endereço e mudou, busca por CRM', async () => {
  const busca = http.createServer((req, res) => {
    const q = new URL(req.url, 'http://x').searchParams.get('q');
    const achado = q.startsWith('Rua Montevideu, 720') ? [{ lat: '-7.2216', lon: '-35.8987', name: 'Centro Médico San Pietro', category: 'healthcare', display_name: 'Centro Médico San Pietro, 720, Rua Montevideu, Prata, Campina Grande', address: { house_number: '720', road: 'Rua Montevideu', suburb: 'Prata', city: 'Campina Grande' } },
      { lat: '-9.9', lon: '-36.5', category: 'place', display_name: 'Longe', address: { house_number: '720' } }] : [];
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(achado));
  });
  await new Promise((ok) => busca.listen(0, ok));
  const antes = process.env.DESPACHO_GEOCODER;
  process.env.DESPACHO_GEOCODER = `http://127.0.0.1:${busca.address().port}`;
  try {
    const cookie = await entrar(contas.a);
    const op = (await chamar('/api/operacoes', { metodo: 'POST', cookie, corpo: { nome: 'Endereço fácil' } })).dados;
    await chamar(`/api/operacoes/${op.id}/importar`, { metodo: 'POST', cookie, corpo: { csv: 'nome;crm;local\nMedica Sem Nada;77001/PB;\nMedico Com Local;77002/PB;Clinica Sem Ponto' } });
    const lista = (await chamar(`/api/operacoes/${op.id}/entregas?pendencia=sem_endereco`, { cookie })).dados;
    assert.deepEqual(lista.map((x) => x.nome).sort(), ['Medica Sem Nada', 'Medico Com Local']);
    assert.deepEqual((await chamar(`/api/operacoes/${op.id}/entregas?busca=77002`, { cookie })).dados.map((x) => x.nome), ['Medico Com Local']);

    // a busca do servidor devolve o lugar na porta e descarta o resultado a 300 km
    const r = (await chamar(`/api/enderecos/buscar?q=${encodeURIComponent('Rua Montevideu, 720')}&cidade=Campina%20Grande`, { cookie })).dados;
    assert.equal(r.length, 1);
    assert.deepEqual([r[0].precisao, r[0].endereco, r[0].nome], ['exato', 'Rua Montevideu, 720 – Prata', 'Centro Médico San Pietro']);

    // escolhido na busca: o local nasce com o ponto e a entrega sai de "sem endereço"
    const semNada = lista.find((x) => x.nome === 'Medica Sem Nada');
    const det = (await chamar(`/api/entregas/${semNada.id}`, { metodo: 'PATCH', cookie, corpo: { novo_local: { nome: 'San Pietro', endereco: r[0].endereco, cidade: r[0].cidade, lat: r[0].lat, lng: r[0].lng, aproximado: false }, complemento: 'sala 1102' } })).dados;
    assert.deepEqual([det.local_nome, det.local_com_ponto, det.complemento], ['San Pietro', true, 'sala 1102']);
    assert.deepEqual((await chamar(`/api/operacoes/${op.id}/entregas?pendencia=sem_endereco`, { cookie })).dados.map((x) => x.nome), ['Medico Com Local']);
    // o mesmo nome reaproveita o local (não duplica)
    const outro = lista.find((x) => x.nome === 'Medico Com Local');
    await chamar(`/api/entregas/${outro.id}`, { metodo: 'PATCH', cookie, corpo: { novo_local: { nome: 'San Pietro', endereco: 'x', lat: -7, lng: -35 } } });
    const locais = (await chamar(`/api/operacoes/${op.id}/locais`, { cookie })).dados.filter((l) => l.nome === 'San Pietro');
    assert.equal(locais.length, 1);
    assert.equal(locais[0].lat, r[0].lat);
    assert.equal((await chamar(`/api/operacoes/${op.id}/entregas?pendencia=mudou`, { cookie })).dados.length, 0);
  } finally {
    process.env.DESPACHO_GEOCODER = antes;
    busca.close();
  }
});
