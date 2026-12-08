// Testes sem banco: ordem das paradas, chave de nomes e leitura de CSV.
import test from 'node:test';
import assert from 'node:assert/strict';
import { otimizar, dividir, melhorOrdem, pontosDaMatriz, distanciaKm, estimarKm, encaixar, simular } from '../src/otimizar.js';
import { chave, lerCsv, lerCoordenada } from '../src/texto.js';
import { classificar, soARua } from '../src/enderecos.js';

test('distância entre dois pontos conhecidos de Campina Grande', () => {
  const acude = { lat: -7.2244, lng: -35.8817 }, parque = { lat: -7.2139, lng: -35.8742 };
  const d = distanciaKm(acude, parque);
  assert.ok(d > 1.2 && d < 1.6, `esperava cerca de 1,4 km, veio ${d}`);
});

test('pontos em linha saem em ordem a partir da partida', () => {
  const paradas = [{ id: 'c', lat: 0, lng: 3 }, { id: 'a', lat: 0, lng: 1 }, { id: 'd', lat: 0, lng: 4 }, { id: 'b', lat: 0, lng: 2 }];
  assert.deepEqual(otimizar(paradas, { lat: 0, lng: 0 }).ordem, ['a', 'b', 'c', 'd']);
});

test('2-opt desfaz o cruzamento que o vizinho mais próximo deixa', () => {
  // quadrado com um ponto extra: a ordem final não pode ser pior que a de entrada
  const paradas = [{ id: 1, lat: 0, lng: 0.01 }, { id: 2, lat: 0.01, lng: 0 }, { id: 3, lat: 0.01, lng: 0.01 }, { id: 4, lat: 0.02, lng: 0 }, { id: 5, lat: 0, lng: 0.02 }];
  const partida = { lat: 0, lng: 0 };
  const r = otimizar(paradas, partida);
  const porId = new Map(paradas.map((p) => [p.id, p]));
  assert.equal(new Set(r.ordem).size, 5);
  assert.ok(estimarKm(r.ordem.map((id) => porId.get(id)), partida) <= estimarKm(paradas, partida) + 1e-9);
});

test('parada sem coordenada vai para o fim e é avisada', () => {
  const r = otimizar([{ id: 'x', lat: null, lng: null }, { id: 'a', lat: 0, lng: 1 }], { lat: 0, lng: 0 });
  assert.deepEqual(r.ordem, ['a', 'x']);
  assert.deepEqual(r.semPonto, ['x']);
});

test('sem paradas e sem partida não quebra', () => {
  assert.deepEqual(otimizar([]).ordem, []);
  assert.equal(otimizar([{ id: 1, lat: 0, lng: 0 }, { id: 2, lat: 0, lng: 1 }]).ordem.length, 2);
});

test('com matriz de tempos, a ordem segue o tempo de carro e não a linha reta', () => {
  // três paradas em linha (a, b, c) saindo de p; pela reta seria a, b, c. A matriz diz que b é contramão: ir a→b
  // custa caro, então compensa a, c e só depois b.
  const partida = { lat: 0, lng: 0 };
  const paradas = [{ id: 'a', lat: 0, lng: 1 }, { id: 'b', lat: 0, lng: 2 }, { id: 'c', lat: 0, lng: 3 }];
  assert.deepEqual(pontosDaMatriz(paradas, partida).length, 4);
  const m = [
    [0, 10, 20, 30],   // partida →
    [10, 0, 500, 12],  // a → (a→b contramão)
    [20, 10, 0, 10],   // b →
    [30, 12, 11, 0],   // c →
  ];
  assert.deepEqual(otimizar(paradas, partida).ordem, ['a', 'b', 'c']);
  assert.deepEqual(otimizar(paradas, partida, m).ordem, ['a', 'c', 'b']);
  // matriz de tamanho errado é ignorada (volta para a linha reta) em vez de quebrar
  assert.deepEqual(otimizar(paradas, partida, [[0]]).ordem, ['a', 'b', 'c']);
});

test('melhorOrdem desfaz um começo ruim do vizinho mais próximo', () => {
  // Pontos numa reta: partida em 0, A em +1, B em -2, C em +3 (índices 0, 1, 2, 3).
  // O vizinho mais próximo sai para A, segue para C e volta tudo até B: 1 + 2 + 5 = 8.
  // O melhor é ir primeiro a B e depois varrer A e C: 2 + 3 + 2 = 7.
  const c = [[0, 1, 2, 3], [1, 0, 3, 2], [2, 3, 0, 5], [3, 2, 5, 0]];
  const r = melhorOrdem([1, 2, 3], c, 0);
  assert.equal(r.custo, 7);
  assert.deepEqual(r.ordem, [2, 1, 3]);
});

test('dividir separa por região, equilibra a carga e respeita o limite', () => {
  // partida no centro; dois grupos de locais: um a leste e um a oeste, 3 locais de 2 entregas cada
  const partida = { lat: 0, lng: 0 };
  const leste = [1, 2, 3].map((i) => ({ id: `L${i}`, lat: 0.001 * i, lng: 0.02, carga: 2 }));
  const oeste = [1, 2, 3].map((i) => ({ id: `O${i}`, lat: 0.001 * i, lng: -0.02, carga: 2 }));
  const r = dividir([leste[0], oeste[0], leste[1], oeste[1], leste[2], oeste[2]], partida, 6);
  assert.equal(r.grupos.length, 2);
  for (const g of r.grupos) assert.equal(new Set(g.map((id) => id[0])).size, 1, `rota misturou leste e oeste: ${g}`);
  // limite menor: nenhuma rota passa de 4 de carga, e ninguém fica de fora
  const r2 = dividir([...leste, ...oeste], partida, 4);
  assert.ok(r2.grupos.every((g) => g.length * 2 <= 4));
  assert.equal(r2.grupos.flat().length, 6);
  // local maior que o limite vira rota só dele; local sem ponto é devolvido à parte
  const r3 = dividir([{ id: 'grande', lat: 0, lng: 0.01, carga: 30 }, { id: 'p', lat: 0, lng: 0.011, carga: 1 }, { id: 'x', lat: null, lng: null, carga: 1 }], partida, 10);
  assert.ok(r3.grupos.some((g) => g.length === 1 && g[0] === 'grande'));
  assert.deepEqual(r3.semPonto, ['x']);
  assert.deepEqual(dividir([], partida, 10), { grupos: [], semPonto: [] });
});

test('chave ignora acento, caixa, pontuação e "Dr."', () => {
  assert.equal(chave('Dr. José  Cleanto Vieira e Silva'), 'JOSE CLEANTO VIEIRA E SILVA');
  assert.equal(chave('Sheva Rovenna Gomes Mendonça'), chave('SHEVA ROVENNA GOMES MENDONCA'));
  assert.equal(chave('  '), '');
});

test('CSV com ponto e vírgula, BOM, aspas e campo com quebra de linha', () => {
  const linhas = lerCsv('﻿Nome;CRM;Local\r\n"Silva; Ana";123/PB;"San Pietro\n3º andar"\r\n\r\nBruno;;\r\n');
  assert.equal(linhas.length, 2);
  assert.deepEqual(linhas[0], { nome: 'Silva; Ana', crm: '123/PB', local: 'San Pietro\n3º andar' });
  assert.equal(linhas[1].nome, 'Bruno');
});

test('CSV com vírgula também é lido', () => {
  assert.deepEqual(lerCsv('nome,local\nAna,Imago'), [{ nome: 'Ana', local: 'Imago' }]);
});

// ── horário de recebimento ──────────────────────────────────────────────────
const H = (h, m = 0) => h * 3600 + m * 60;

test('encaixar: dentro do horário, antes de abrir, no intervalo do almoço e depois de fechar', () => {
  const dia = [[H(8), H(12)], [H(14), H(18)]];
  assert.deepEqual(encaixar(H(9), dia), { inicio: H(9), espera: 0, atraso: 0, fora: false });
  assert.deepEqual(encaixar(H(7), dia), { inicio: H(8), espera: 3600, atraso: 0, fora: false });
  assert.deepEqual(encaixar(H(13), dia), { inicio: H(14), espera: 3600, atraso: 0, fora: false });
  assert.deepEqual(encaixar(H(19), dia), { inicio: H(19), espera: 0, atraso: 3600, fora: true });
  assert.deepEqual(encaixar(H(3), []), { inicio: H(3), espera: 0, atraso: 0, fora: false });
});

// três locais em linha, a 10 minutos um do outro, saindo da partida (índice 0 da matriz); 10 minutos em cada parada
const LINHA = [[0, 600, 1200, 1800], [600, 0, 600, 1200], [1200, 600, 0, 600], [1800, 1200, 600, 0]];
const PARTIDA = { lat: 0, lng: 0 };
const tresEmLinha = (janelas) => ['a', 'b', 'c'].map((id, i) => ({ id, lat: 0, lng: i + 1, janelas: janelas[id] }));
const SAINDO_AS_8 = { saida: H(8), servico: () => 600 };

test('local que fecha cedo passa na frente, mesmo sendo o mais distante', () => {
  const paradas = tresEmLinha({ c: [[H(8), H(8, 35)]] });
  // pelo menor caminho o último chegaria às 08:50, com o local fechado desde 08:35
  assert.deepEqual(otimizar(paradas, PARTIDA, LINHA).ordem, ['a', 'b', 'c']);
  assert.equal(simular([1, 2, 3], LINHA, 0, H(8), [null, { servico: 600 }, { servico: 600 }, { servico: 600, janelas: paradas[2].janelas }]).fora, 1);
  assert.equal(simular([3, 2, 1], LINHA, 0, H(8), [null, { servico: 600 }, { servico: 600 }, { servico: 600, janelas: paradas[2].janelas }]).fora, 0);
  assert.deepEqual(otimizar(paradas, PARTIDA, LINHA, SAINDO_AS_8).ordem, ['c', 'b', 'a']);
});

test('local que só abre mais tarde fica para o fim, em vez de o entregador esperar na porta', () => {
  const r = otimizar(tresEmLinha({ a: [[H(10), H(12)]] }), PARTIDA, LINHA, SAINDO_AS_8);
  assert.equal(r.ordem.at(-1), 'a');
});

test('sem horário em nenhum local, a ordem pelo relógio é a do menor caminho', () => {
  assert.deepEqual(otimizar(tresEmLinha({}), PARTIDA, LINHA, SAINDO_AS_8).ordem, ['a', 'b', 'c']);
  // e sem a matriz do serviço de ruas (linha reta) o horário continua valendo
  assert.deepEqual(otimizar(tresEmLinha({ c: [[H(8), H(8, 20)]] }).map((p) => ({ ...p, lng: p.lng / 100 })), PARTIDA, null, SAINDO_AS_8).ordem, ['c', 'b', 'a']);
  // com folga no horário, o menor caminho já serve e é mantido
  assert.deepEqual(otimizar(tresEmLinha({ c: [[H(8), H(8, 35)]] }).map((p) => ({ ...p, lng: p.lng / 100 })), PARTIDA, null, SAINDO_AS_8).ordem, ['a', 'b', 'c']);
});

test('horário impossível não trava a ordem: a parada fica marcada como fora e as outras seguem', () => {
  const paradas = tresEmLinha({ b: [[H(6), H(7)]] });
  const r = otimizar(paradas, PARTIDA, LINHA, SAINDO_AS_8);
  assert.equal(new Set(r.ordem).size, 3);
});

// ── busca de endereços ──────────────────────────────────────────────────────
test('resultado da busca: porta, rua ou vago demais', () => {
  assert.equal(classificar({ category: 'place', addresstype: 'place', address: { house_number: '120', road: 'Rua das Flores' } }), 'exato');
  assert.equal(classificar({ category: 'amenity', type: 'clinic', address: { road: 'Rua X' } }), 'exato');
  assert.equal(classificar({ category: 'highway', type: 'residential', addresstype: 'road', address: { road: 'Rua das Flores' } }), 'rua');
  assert.equal(classificar({ category: 'boundary', type: 'administrative', addresstype: 'city', address: { city: 'Campina Grande' } }), 'vago');
  assert.equal(classificar({ category: 'place', type: 'suburb', addresstype: 'suburb', address: { suburb: 'Centro' } }), 'vago');
});

test('do endereço escrito, só a rua (para a segunda tentativa da busca)', () => {
  assert.equal(soARua('Rua das Flores, 120, Centro'), 'Rua das Flores');
  assert.equal(soARua('Av. Brasil 500'), 'Av. Brasil');
  assert.equal(soARua('Rua 13 de Maio, nº 45 - Centro'), 'Rua 13 de Maio');
  assert.equal(soARua('Rua Sem Número'), null);
});

test('número no nome da rua não é confundido com o número da casa', () => {
  assert.equal(soARua('Rua 13 de Maio'), null);
  assert.equal(soARua('Rua 7 de Setembro, 300'), 'Rua 7 de Setembro');
  assert.equal(soARua('Rua Treze de Maio 45A - Centro'), 'Rua Treze de Maio');
});

test('coordenada da planilha: colunas separadas, coluna única do Google Maps, link, vírgula decimal e invertida', () => {
  assert.deepEqual(lerCoordenada({ lat: '-7.2306', lng: '-35.8811' }), { lat: -7.2306, lng: -35.8811 });
  assert.deepEqual(lerCoordenada({ latitude: '-7,2306', longitude: '-35,8811' }), { lat: -7.2306, lng: -35.8811 });
  assert.deepEqual(lerCoordenada({ coordenadas: '-7.2306, -35.8811' }), { lat: -7.2306, lng: -35.8811 });
  assert.deepEqual(lerCoordenada({ coordenadas: '-7,2306, -35,8811' }), { lat: -7.2306, lng: -35.8811 });
  assert.deepEqual(lerCoordenada({ link: 'https://www.google.com/maps/place/X/@-7.2306123,-35.8811456,17z' }), { lat: -7.2306123, lng: -35.8811456 });
  assert.deepEqual(lerCoordenada({ lat: '-35.8811', lng: '-7.2306' }), { lat: -7.2306, lng: -35.8811 });
  assert.equal(lerCoordenada({ nome: 'Ana' }), null);
  assert.equal(lerCoordenada({ coordenadas: '' }), null);
  assert.deepEqual(lerCoordenada({ coordenadas: 'perto da praça' }), { invalida: true });
  assert.deepEqual(lerCoordenada({ lat: '-7.23', lng: '' }), { invalida: true });
  assert.deepEqual(lerCoordenada({ lat: '0', lng: '0' }), { invalida: true });
});
