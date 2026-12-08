# Onde paramos

## 08/12/2026 (tarde): usuários por conta, e-mail, partida avulsa, apagar operação

- **Usuários dentro da conta** (migração `20261208140000_usuarios.sql`): tabela de plataforma `usuarios` (login por
  conta, papel administrador/operador, ativo, senha provisória). O login antigo de cada conta virou o usuário
  principal (login = identificador da conta); um gatilho em `contas` cria o principal em conta nova e leva para ele
  a senha da conta quando ela muda pelos caminhos antigos. Sessão = conta + usuário (sessão antiga vale como o
  principal); o usuário é conferido a cada pedido (desativado perde o acesso na hora). Entrada: Conta + Usuário
  (em branco = principal) + Senha, em vapt.sortecnologia.com.br/entrar (não há login por subdomínio).
  Configurações → Equipe: "Usuários da conta" (administrador) e "Histórico de alterações" (todos).
- **Registro de quem fez o quê**: tabela `alteracoes` (RLS por conta), gravada automaticamente para toda ação do
  painel listada em `ACOES` (servidor.js), sem o corpo do pedido.
- **Envio por e-mail** (`src/email.js`): dados de acesso, link do entregador/rota e acompanhamento, com logo do
  Vapt, botão "Acesse aqui o sistema" e assinatura da Sort. Precisa das variáveis SMTP_* no EasyPanel.
- **Ponto de partida avulso por rota**, **apagar operação** e **redefinir a senha do developer** pelo EasyPanel.


## 08/12/2026: virou Vapt, produto da Sort

- Repositório transferido para `Sort-Tecnologia/despacho` (privado).
- Nome **Vapt**, escolhido pelo Davi (endereço `vapt.sortecnologia.com.br`). Identidade: fonte Outfit (hospedada
  em `public/assets`), tinta da Sort `#0d0422`, laranja Vapt `#ff5c1a` (da onda amarelo-laranja da Sort) com texto
  escuro em cima, ícone "V" de visto com traços de velocidade. Pinos do mapa na tinta, caminho e saída em laranja.
- Landing na raiz (`public/landing.html`) com prints reais da conta de demonstração (`public/assets/landing`,
  regerar com `node testes/telas.mjs` e copiar 12, 13, 19 e 20). Contato: contato@sortecnologia.com.br.
- Rotas: `/` (landing ou painel, conforme a sessão), `/entrar`, `/painel`; "Vapt Central" e "Vapt Entrega" na tela
  inicial do celular. APK antigo saiu do repositório; `/Vapt.apk` só existe depois de gerado para o endereço novo.
- Falta: DNS + serviços no EasyPanel da Sort (Davi), decidir se os dados de `despacho.imagoradiologia.cloud` vêm
  junto, gerar o APK novo, e a catalogação dos nomes de médicos (escopo a definir).


Atualizado em 28/11/2026. Leia isto antes de retomar.

## Em uma frase

O Despacho funciona inteiro no computador (campanha Vinhos 2026 carregada, rotas por ruas, tempo real,
acompanhamento, resultados) e está versionado (repositório privado `davicavalcanti1/despacho`, desde 27/11), mas
**não está publicado**: o entregador ainda não consegue usar da rua.

## Como subir de novo

1. Ligar o Postgres portátil do Bistroo (ver a memória `mesa-postgres-local`): porta 5433.
2. Na pasta `C:\Users\davic\despacho`: `npm start` → http://localhost:3400
3. Conta `imago`. Se a senha se perdeu: `npm run conta -- imago` gera outra e mostra uma vez.

Conferência: `npm test` (31 testes) e `node testes/telas.mjs` (percorre 34 telas no Edge sem janela).

## O que espera resposta do Davi

Para publicar, das três perguntas duas foram respondidas em 27/11: repositório privado criado, e o banco será
um Postgres separado, só do Despacho, criado como serviço no EasyPanel (o servidor prepara papéis, banco e tabelas
na primeira subida, com `DESPACHO_DB_ADMIN`). Falta:

1. Qual endereço usar. Para começar serve o endereço que o EasyPanel dá ao serviço; um domínio próprio entra depois.

As variáveis prontas para colar no EasyPanel, com senhas novas, estão em `dados/variaveis-vps.txt` (fora do
repositório). O EasyPanel publica a partir do GitHub: os commits locais precisam ser enviados antes.

O passo a passo da publicação está pronto em `docs/IMPLANTACAO.md`. O `Dockerfile` nunca foi construído (o
computador não tem Docker): o primeiro build na VPS é também o primeiro teste dele.

Outras pendências de decisão:

- "Dr. Na Hora, Dr. Integração não contam": tratei como "clínica popular não vale como endereço do médico" e deixei
  sem local os 9 que só tinham esse endereço. Se era para tirar esses médicos da lista, é cancelar as entregas.
- O que significam os nomes em vermelho na lista de 2025 (PDF): nunca respondido.
- Rentabilização do sistema: ele disse que pensa depois.

## Estado da campanha Vinhos 2026

| | |
|---|---|
| Entregas | 300 (269 mantidos de 2025 + 31 novos) |
| Em rota (7 rotas de demonstração, 30/11/2026, limite 40) | 241 |
| Em local sem ponto no mapa (7 locais) | 7 |
| Sem local nenhum | 52 |
| Locais com ponto | 89 de 96; 25 com ponto aproximado |

O que é de mentira e precisa ser refeito antes de valer:

- **A confirmação dos endereços.** Os 255 endereços foram marcados como confirmados em massa, a pedido do Davi, só
  para ver as rotas. Ninguém ligou para conferir. Marca de tempo da primeira leva: `2026-11-27T20:20:56Z`.
- **As 7 rotas.** São demonstração: data, limite de 40 e ausência de entregador foram escolhas minhas.
- **O tempo parado por parada** (3 min + 1 min por entrega) é estimativa minha; a previsão de chegada depende dele.

Locais ainda sem ponto, sem nenhuma fonte: Ao Lado da Isomed, Cliguia, Clínica Varizes, Femini, Privilege Center,
Prosangue Caixa, Residencial Aquarius. Só quem entregou no ano passado sabe onde ficam.

## Os 52 médicos sem local

A fonte que resolve é a consulta de profissionais do CNES (em quais estabelecimentos cada médico atende). Eu não
consigo rodar: a proteção de permissões barrou duas vezes. O programa está pronto e **nunca foi executado**:

```
node dados/imago/cnes-vinculos.mjs x dados/cnes/vinculos.json --inspecionar "RIVALDO FERNANDES FILHO"
node dados/imago/cnes-vinculos.mjs dados/imago/medicos.json dados/cnes/vinculos.json
```

O Davi roda os dois (com `!` na frente, no prompt). O primeiro mostra o formato da resposta; é provável que algum
nome de campo precise de ajuste antes do segundo.

## O que foi construído (ordem em que entrou)

1. Base: operação, importação por CSV, cadastro com endereços em três estados, locais, rotas, link do entregador,
   folha de impressão, desfechos que corrigem o cadastro, isolamento por conta, API de integração.
2. Lista anual pelo NetRis (`npm run netris:ranking`).
3. Pesquisa de endereços: CNES (estabelecimentos), OpenStreetMap, ViaCEP, numeração métrica das ruas.
4. Mapa: pinos em leque, ponto aproximado, visão Lista/Mapa em Locais, mapa geral das rotas.
5. Rotas por ruas (OSRM): tempo de carro, linha pelas ruas, divisão por região, mover parada, trocar entregador.
6. Ao vivo: posição do entregador, painel que se atualiza sozinho, previsão de chegada, fila sem sinal no celular.
7. Acompanhamento para quem recebe, entregadores e distribuição automática, aba Resultados, página instalável.
8. Publicação preparada: `Dockerfile`, `/saude`, migração na subida, `docs/IMPLANTACAO.md`.
9. Uso na rua (27/11 à noite): página do entregador com a parada da vez em destaque, Navegar e Waze, concluídas
   recolhidas; "Registrar todas" por parada (207 das 241 entregas em rota estão em parada com mais de um
   destinatário; San Pietro tem 32); posição do celular no histórico de cada registro; planilha da operação.
10. Horário de recebimento por local e hora de saída por rota, com a ordem das paradas feita pelo relógio e a
    previsão em hora de relógio (migração `20261128070000_horarios`, já aplicada no banco local).
11. Acompanhamento do dia: alertas na lista de rotas e no Início (atraso contra o plano, parada fora do horário,
    entregador sem posição, rota na rua sem entregador).

## O que falta para "tão bom quanto o iFood" (a régua que o Davi deu)

Lista completa e ordenada, entregue ao Davi em 27/11 à noite (ver a seção seguinte). Resumo do que continua valendo:

- Publicar com https (sem isso o celular não manda posição nem instala).
- Aplicativo nativo: posição com a tela apagada e notificação de rota nova.
- Trânsito: exige serviço pago de dados (Google, TomTom ou HERE).
- Atribuição por proximidade em tempo real (coisa do uso no Bistroo).
- OSRM próprio: o servidor público serve para a campanha, não para uso diário.
- Teste em celular de verdade, na rua: nada do tempo real foi testado fora do navegador do computador.

## Ordem combinada a partir de 27/11 à noite

Pedido do Davi: deixar pronto o mais rápido possível para usar já nos vinhos e depois servir de modelo para
integrar ao cardápio (Bistroo), "se baseando no iFood mas sem a parte da compra".

**Bloco 1, para os vinhos saírem (nesta ordem):**

1. Publicar com https. Depende das duas respostas acima. Sem isso nada do que existe funciona no celular.
2. Teste na rua com um celular de verdade: uma rota curta, localização ligada, um registro sem sinal.
3. Dados de verdade: confirmar os endereços (a confirmação em massa foi de demonstração), os 52 sem local, os 7
   locais sem ponto, refazer as rotas com dia, limite e entregadores reais.
4. FEITO (27/11): horário de cada local entrando na ordem das paradas. Falta cadastrar os horários reais: nenhum
   dos 96 locais da campanha tem horário preenchido, e as 7 rotas de demonstração saem todas às 8h.
5. FEITO (27/11): acompanhamento do dia, como alertas na lista de rotas e no Início (sem tela nova).
6. FEITO (27/11): "Deixar para depois" na parada da vez e reordenação do que falta quando o entregador faz uma
   parada fora da ordem (migração `20261128090000_paradas_adiadas`).

7. FEITO (27/11, pedido do Davi: "redesign visual" e "link para instalar no celular"): identidade nova (índigo,
   logo, mapa em tons neutros), Rotas com mapa em tela cheia, paradas em linha do tempo, página do entregador
   refeita (parada da vez, ação presa embaixo, seguintes recolhidas) e o aplicativo do entregador com link fixo
   (`/m/<código>`, migração `20261128110000_acessos`). É o item 7 do bloco 2, adiantado. `npm run demo` monta
   uma conta de demonstração. O redesenho ainda não foi visto nem aprovado por ele.

8. FEITO (27/11, pedido do Davi: "jogar uma lista com vários endereços e ele já faz a rota"): planilha simples
   (nome e endereço), busca automática do ponto de cada endereço em segundo plano e rotas montadas sozinhas ao
   fim da busca (`src/enderecos.js`, `src/pontos.js`). Com a busca gratuita os pontos saem "pela rua" em Campina
   Grande; para acertar a porta, o caminho é a busca do Google (paga) ou estimar pela numeração métrica da rua.
   Ainda vale para campanha: nome repetido na mesma operação é ignorado (para restaurante isso precisa mudar).

9. FEITO (27/11, "refinar pra entregar os vinhos sem complicação"): atalhos de quem recebeu, dia e nome da rota
   na tela, marcar ponto direto da entrega e "Recomeçar esta operação" (limpar testes). Na campanha real há teste
   misturado: 2 entregas da Rota 7 registradas como entregues ("recebido por rayssa"), as 7 rotas de demonstração e
   os 255 endereços confirmados em massa. Recomeçar é decisão do Davi, pelo painel.

10. FEITO (27/11, "edite tudo para ficar simples de usar e que condiza com a realidade"): a confirmação de
    endereço deixou de travar a rota (pronta = local com ponto no mapa); Início com três passos; "Montar rotas"
    como ação principal, já repartindo entre os entregadores; "Liberar rotas" em lote; "Mais opções" recolhendo o
    que se usa pouco nas gavetas; aviso de parada longe das outras. A limpeza dos dados de teste da campanha real
    foi feita depois, com autorização expressa dele (item 11). Há cópia do banco de antes em `dados/copias/`.

11. FEITO (27/11, a pedido do Davi): testes limpos da campanha (7 rotas de demonstração desfeitas, 2 registros
    apagados) e pesquisa dos médicos sem local. A fonte que funcionou foi um diretório público que republica o
    cadastro nacional de estabelecimentos (CNES) e abre a página de cada médico pelo CRM
    (`dados/imago/diretorio-vinculos.mjs`, resultado em `dados/pesquisa-web/vinculos.json`). Dos 52 sem local: 11
    ficaram com local definido, 17 com opções de um clique ("Outros endereços conhecidos" na entrega), 9 só
    aparecem fora de Campina Grande, em clínica popular ou em unidade básica, e 15 não têm registro (4 deles sem
    CRM na lista). Nada foi confirmado: os endereços entraram como herdados. A planilha de trabalho, com o telefone
    de cada local, está na área de trabalho ("Despacho - médicos sem local (pesquisa).csv").
    Campanha agora: 300 entregas, 252 prontas, 41 sem local, 7 locais sem ponto, nenhuma rota.

Do bloco 1 só resta o que depende do Davi e da rua: publicar (1), testar com celular (2) e os dados reais (3).

**Bloco 2, para virar modelo do Bistroo:**

7. Entregador com acesso próprio (as rotas e os pedidos dele), no lugar de um link por rota; disponível/indisponível.
8. Pedido avulso: entra pela API, é oferecido ao entregador livre mais próximo, ele aceita ou recusa.
9. Coleta e entrega (retirar no restaurante, levar ao cliente) e hora em que o pedido fica pronto.
10. Aviso de volta para o sistema de origem a cada mudança de situação (hoje o Bistroo teria de ficar perguntando).
11. Mensagem automática para quem recebe (saiu, está chegando, entregue) pelo WhatsApp oficial; código de entrega.
12. Área de entrega e taxa por distância; endereço escrito pelo cliente virando ponto no mapa.
13. Acerto com o entregador (por entrega, por km) e avaliação da entrega.
14. Infraestrutura de uso diário: servidor de rotas próprio, trânsito (pago), aplicativo instalado de verdade
    (posição com a tela apagada, notificação), avisos ao vivo com mais de um servidor.

## Onde estão as coisas

| O quê | Onde |
|---|---|
| Código | `C:\Users\davic\despacho` (README.md explica a estrutura) |
| Dados reais, fora de qualquer repositório | `despacho\dados\` (lista convertida, coleta do NetRis, CNES, OSM) |
| Decisões de endereço de cada local e médico | `dados\imago\locais-pesquisados.mjs`, `pontos-rodada2.mjs`, `interpolar-pontos.mjs` |
| Listas de origem | `C:\Users\davic\OneDrive\Desktop\Vinhos 2026\` (A, B e C) |
| Lista de 2025 | `Downloads\VINHOS-part.-FINAL_1_ (1).pdf` |
| Banco local | Postgres portátil, banco `despacho`, porta 5433 |
