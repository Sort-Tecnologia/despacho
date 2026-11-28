// Testes sem banco: ordem das paradas, chave de nomes e leitura de CSV.
import test from 'node:test';
import assert from 'node:assert/strict';
import { otimizar, dividir, melhorOrdem, pontosDaMatriz, distanciaKm, estimarKm } from '../src/otimizar.js';
import { chave, lerCsv } from '../src/texto.js';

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
