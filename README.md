# Vapt (antigo Despacho)

Produto da Sort Tecnologia. Endereço oficial: https://vapt.sortecnologia.com.br. A raiz mostra a página de
apresentação (`public/landing.html`) para quem não entrou; `/entrar` é a entrada e `/painel` o painel.

Sistema de entregas: lista do ano, cadastro de locais, rotas e comprovante. Nasceu para a entrega anual de
vinhos da IMAGO aos médicos solicitantes e foi desenhado para servir também a entregas de restaurante (Bistroo).

Mesmo molde do Bistroo: Node puro (sem framework), Postgres, telas em HTML e JavaScript sem etapa de build.

## Como funciona

1. **Lista.** Uma operação (ex.: "Vinhos 2026") recebe a lista de destinatários por arquivo CSV.
2. **Cadastro que aprende.** Cada destinatário tem endereços em três estados: *confirmado*, *herdado* (veio de
   lista anterior, ninguém conferiu) e *falhou* (uma entrega bateu lá e a pessoa não estava mais).
3. **Locais.** Um local é um prédio ou clínica e vira uma parada; vários destinatários recebem no mesmo local.
   Cada local precisa de um ponto no mapa. Uma entrega está **pronta** quando tem local e o local tem ponto.
   Endereço herdado de outro ano não trava nada: quem confere é a própria entrega, pelo desfecho.
4. **Rotas.** "Montar rotas" divide tudo o que está pronto em rotas por região, ordena as paradas pelo tempo de
   carro a partir do ponto de partida, desenha o caminho pelas ruas e reparte as rotas entre os entregadores.
   "Liberar rotas" manda todas para o aplicativo de cada um. Dá para montar uma rota à mão, trocar o entregador,
   mover uma parada de uma rota para outra e imprimir a folha. Parada muito longe das outras aparece avisada.
5. **Desfecho.** O entregador registra o que houve. É isso que corrige o cadastro para o ano seguinte:
   entregue confirma o endereço; "mudou de endereço" marca o endereço como antigo e devolve a entrega sem local;
   "não atende mais" tira a pessoa das próximas listas; ausente ou fechado devolve a entrega para a fila.
   Na página dele a parada da vez fica em destaque (com Navegar e Waze), as seguintes abaixo e as concluídas
   recolhidas. Parada com vários destinatários tem "Registrar todas": um nome de quem recebeu e uma foto valem
   para todos, e dá para tirar da lista quem ficou de fora. De uma vez só entram entregue, ausente e local fechado.
6. **Ano seguinte.** A lista nova entra só com nome e documento (CRM); quem já está no cadastro recebe o
   endereço conhecido, e só os novos ficam sem local.

## Aplicativo do entregador

Cada entregador tem um endereço fixo, só dele (`/m/<código>`), gerado no painel em Rotas → Entregadores →
"Aplicativo". Abre no celular sem senha, pode ser instalado (no Android o navegador oferece; no iPhone é pelo menu
Compartilhar → "Adicionar à Tela de Início") e mostra as rotas liberadas para ele. A rota nova aparece sozinha
quando é liberada, sem ninguém mandar link. "Trocar link" derruba o aplicativo já instalado; tirar o entregador da
lista também. O link avulso de uma rota (`/e/<código>`) continua existindo para quem não tem o aplicativo.

Para ver funcionando sem tocar nos dados de verdade: `npm run demo` monta a conta "demo" (nomes fictícios, uma rota
de hoje liberada) e mostra a senha do painel e o endereço do aplicativo.

## Horário e acompanhamento do dia

- **Horário de recebimento.** Cada local pode ter até dois períodos (manhã e tarde, com o almoço fechado no meio).
  Em branco, recebe a qualquer hora. Cada rota tem uma hora de saída (padrão 8h).
- **Ordem pelo relógio.** Quando algum local da rota tem horário, a ordem das paradas deixa de ser só o menor
  caminho: o sistema percorre a rota no relógio (saída, direção, tempo parado em cada lugar) e evita chegar com o
  local fechado, mesmo que o caminho fique mais longo. Local que só abre mais tarde vai para o fim, em vez de o
  entregador esperar na porta. Vale em "Nova rota", "Dividir tudo em rotas" e "Menor caminho".
- **Previsão em hora de relógio.** Cada parada mostra a chegada prevista (08:40), a espera quando chega antes de
  abrir e o aviso "chega com o local fechado" quando a rota não alcança o horário. Com a rota ainda sendo montada
  (ou liberada de véspera) a conta parte da hora de saída; com a rota na rua no dia dela, parte de agora.
- **Alertas.** A lista de rotas e o Início mostram o que pede atenção: rota atrasada em relação ao plano (10 min
  ou mais), parada fora do horário, entregador que parou de mandar posição há mais de 5 min e rota na rua sem
  entregador definido. Com rota na rua a tela se atualiza a cada minuto.
- Sem o serviço de ruas a previsão continua existindo, estimada pela linha reta (25 km/h de média na cidade).

O horário conta só a hora do dia, não o dia da semana, e considera que chegar antes de fechar basta.

## Quando o entregador sai do roteiro

- **Deixar para depois.** Na parada da vez, o entregador pode deixá-la para o fim da rota (chegou e estava
  fechado, quem recebe saiu). Ela fica marcada, o painel é avisado e a parada seguinte assume. É diferente de
  "local fechado", que devolve as entregas para a fila de outra rota.
- **Parada feita fora da ordem.** Se ele termina uma parada que não era a da vez, o que falta é reordenado a
  partir de onde ele está: a posição do celular, se foi mandada nos últimos 5 minutos; senão a última parada
  feita. O registro dele não espera por isso: a ordem nova chega à página alguns segundos depois.
- **"Menor caminho" com a rota em andamento** mexe só no que falta; o que já foi feito não sai do lugar e o que
  foi deixado para depois continua no fim.

## Ao vivo

- O entregador liga "Compartilhar localização" na página dele; o celular manda a posição a cada 10 segundos e o
  painel mostra o pino dele andando, no mapa da rota e no mapa geral. Do caminho só a última posição fica guardada,
  e ela é apagada quando a rota termina. O que fica é a posição do celular na hora de cada registro (só com a
  localização ligada): entra no histórico da entrega como parte do comprovante, com a distância até o ponto do local.
- O painel se atualiza sozinho (Server-Sent Events em `/api/ao-vivo`): entrega registrada, rota alterada e posição
  nova chegam sem recarregar. A bolinha verde no alto indica que a ligação está ativa.
- Cada parada mostra a chegada prevista: tempo de carro de cada trecho mais o tempo parado nas anteriores
  (`DESPACHO_ATENDIMENTO_PARADA_S`, padrão 180, e `DESPACHO_ATENDIMENTO_ENTREGA_S`, padrão 60). As horas são
  contadas no fuso de `DESPACHO_FUSO` (padrão `America/Fortaleza`).
- Sem sinal, o registro do entregador fica guardado no celular e é enviado quando a conexão volta.

Limites: a localização só funciona em endereço seguro (https, ou localhost no computador) e só enquanto a página
do entregador está aberta com a tela acesa. Acompanhamento com a tela apagada exige aplicativo instalado.

## Rodar no computador

Precisa de Node 22.13 ou mais novo e de um Postgres (o portátil do Bistroo serve: `localhost:5433`, senhas "dev").

```bash
npm install
npm run banco:local              # cria os papéis, o banco "despacho" e aplica as migrações
npm run conta -- imago "IMAGO"   # cria a conta e mostra a senha do painel (rodar de novo troca a senha)
npm start                        # http://localhost:3400
```

Testes: `npm test` (unidade e fluxo inteiro contra o banco local) e `node testes/telas.mjs` (abre as telas no
Edge sem janela com dados fictícios, salva capturas e acusa erro de console).

## Lista anual pelo NetRis

```bash
npm run netris:ranking -- --inicio 2025-11-27 --fim 2026-11-26 --top 300 --saida dados/lista-2026.csv
```

Baixa os atendimentos do período (só leitura, sem dado de paciente), conta os exames atendidos por médico
solicitante, unifica cadastros repetidos e grava o CSV pronto para importar no painel. Precisa de
`NETRIS_BASE_URL`, `NETRIS_TOKEN` e `NETRIS_FILIAL_ID` no `.env`. Dias já baixados não são baixados de novo.

## Lista de endereços direto para a rota

Para despachar uma lista do dia, basta um CSV com `nome` e `endereco` (`bairro`, `cidade` e `telefone` ajudam).
Na importação:

1. O endereço escrito vira o local da entrega e já entra confirmado (é o endereço dado por quem pediu).
2. Em segundo plano, cada endereço é procurado no mapa (OpenStreetMap, uma consulta por segundo; só o texto do
   endereço sai do sistema). Quando a busca acha a porta, o ponto é exato; quando acha só a rua, o ponto fica
   marcado como aproximado, serve para ordenar a rota e o entregador navega pelo endereço escrito. Bairro ou
   cidade inteira não servem de ponto, e resultado a mais de 60 km da partida é descartado.
3. Com "Montar as rotas sozinho" marcado, as rotas são montadas assim que a busca termina, com tudo o que está
   pronto na operação. O que não foi achado fica listado para marcar à mão em Locais.

Em Locais, "Achar pontos pelo endereço" repete a busca para o que ficou sem ponto. Local que só tem nome (sem
endereço escrito) não é procurado: buscar um prédio pelo nome acha qualquer coisa com aquele nome.

Limite: o mapa aberto quase não tem numeração de casa em muitas cidades (em Campina Grande, sete endereços
comerciais testados saíram todos "pela rua"). `DESPACHO_GEOCODER` troca o serviço de busca ou o desliga (`off`).

## Arquivo de importação

CSV com `;` ou `,`. Só `nome` é obrigatório.

| Coluna | Para quê |
|---|---|
| `nome` | Destinatário |
| `documento` | Identificação estável (CRM, telefone). É por ela que o cadastro reconhece a pessoa no ano seguinte |
| `endereco`, `bairro` | Sem a coluna `local`, o endereço escrito vira o local e é procurado no mapa |
| `telefone` | O entregador liga com um toque |
| `lat`, `lng` | Ponto no mapa, quando a lista já traz |
| `local` | Local de entrega. Aceita alternativas com ` \| ` e complemento com ` :: ` (ex.: `San Pietro :: 3º andar \| Oncol`) |
| `complemento`, `endereco`, `cidade` | Detalhes do primeiro local |
| `posicao`, `pontos`, `origem`, `observacao`, `quantidade`, `descricao` | Informação da entrega |

## Integração (Bistroo e outros)

Com uma chave da conta (`POST /api/conta/chave-api`, pelo painel logado), outro sistema cria e consulta entregas:

```
POST /api/v1/entregas      Authorization: Bearer <chave>
{ "ref_externa": "pedido-77", "destinatario": { "nome": "...", "telefone": "..." },
  "local": { "nome": "Rua das Flores, 10", "lat": -7.2, "lng": -35.9 }, "descricao": "2 pizzas", "quantidade": 2 }

GET /api/v1/entregas/pedido-77
```

A mesma `ref_externa` nunca cria duas entregas. As entregas da API caem numa operação contínua ("Pedidos").

## Estrutura

| Pasta | O que é |
|---|---|
| `banco/migracoes/` | Esquema (formato do dbmate). Toda tabela de dados tem `conta_id` e RLS forçado |
| `src/regras.js` | Regras: importação, confirmação, rotas, desfechos |
| `src/otimizar.js` | Ordem das paradas e divisão em rotas (funções puras; aceitam a matriz de tempos de carro) |
| `src/ruas.js` | Trajeto por ruas (OSRM): tempo entre os pontos e desenho do caminho. Opcional: sem ele, linha reta |
| `src/servidor.js` | Rotas HTTP: painel, entregador, API de integração |
| `src/fontes/netris.mjs` | Lista anual a partir do NetRis |
| `public/` | Painel, página do entregador e folha de impressão |
| `dados/` | Dados reais e fotos de comprovante. Fora do repositório |

## Limites conhecidos

- O trajeto por ruas vem de um servidor OSRM (`DESPACHO_OSRM`; por padrão, o público de demonstração). Considera mão
  de rua, não considera trânsito. Para uso contínuo (Bistroo), o certo é ter um servidor próprio.
- O link do entregador vale enquanto não for gerado outro para a mesma rota.
- O mapa usa OpenStreetMap; a busca de endereço envia só o texto do endereço.

## Antes da entrega de verdade

- **Recomeçar a operação.** No fim do Início, "Recomeçar esta operação..." limpa os testes: desfaz todas as rotas,
  apaga os registros de entrega e desfaz o que eles tinham mudado no cadastro (endereço marcado como antigo, pessoa
  marcada como "não atende mais"). A lista, os locais e os pontos no mapa ficam. Opcionalmente os endereços voltam
  para "a confirmar". Não tem volta e pede o nome da operação escrito.
- **Dia e nome da rota** mudam na tela da rota ("Dia" e "Renomear").
- **Quem recebeu com um toque.** Na folha de registro do entregador: quem já recebeu naquela parada, "O próprio
  destinatário" e os papéis de sempre (Recepção, Secretária, Portaria), que deixam o nome para completar.
- **Local sem ponto.** Ao definir o local de uma entrega, se ele ainda não tem ponto no mapa a própria gaveta
  oferece marcar na hora.

## O que mais existe

- **Acompanhamento para quem recebe.** Em cada entrega, "Gerar link de acompanhamento" cria um endereço sem senha
  (`/a/<código>`) que mostra a situação da entrega e, com o entregador na rua, a chegada prevista, quantas paradas
  faltam antes e o mapa. A API de integração já devolve esse link ao criar a entrega.
- **Entregadores e distribuição.** Em Rotas, "Entregadores" cadastra quem entrega; "Distribuir entregadores"
  reparte as rotas sem dono, equilibrando o tempo de trabalho de cada um no dia.
- **Resultados.** A aba mostra quanto foi entregue, quanto de primeira, por que não entregou, o previsto contra o
  real de cada rota e o total por entregador.
- **Planilha.** "Baixar planilha" (em Entregas e em Resultados) traz a operação inteira, uma linha por entrega:
  situação, quem recebeu, quando, quem registrou, em qual rota e a que distância do local. Abre direto no Excel.
  As horas saem no fuso de `DESPACHO_FUSO` (padrão `America/Fortaleza`).
- **Instalável no celular.** A página do entregador tem manifesto e service worker: pode ir para a tela inicial e
  abre sem sinal (os registros feitos sem sinal ficam na fila do aparelho).
- **Publicação.** `Dockerfile` na raiz e passo a passo em `docs/IMPLANTACAO.md`.
