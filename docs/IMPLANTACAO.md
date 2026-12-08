# Publicar o Vapt (EasyPanel, com https)

O sistema se chama **Vapt** desde 08/12/2026 (antes, Despacho) e é produto da Sort Tecnologia. Os nomes internos
continuam `despacho` (variáveis `DESPACHO_*`, banco e papéis `despacho`): trocar não muda nada para quem usa.

## Endereço oficial: vapt.sortecnologia.com.br (EasyPanel da Sort)

1. DNS: na zona de `sortecnologia.com.br` (Hostinger), registro `A` com nome `vapt` apontando para `31.97.24.35`
   (o mesmo IP de `midia.sortecnologia.com.br`).
2. No EasyPanel da Sort, no projeto escolhido: serviço Postgres `vapt-db` e serviço App `vapt` (repositório
   `Sort-Tecnologia/despacho`, branch `main`, build pelo `Dockerfile`, porta 3400, volume em `/app/dados`,
   domínio `vapt.sortecnologia.com.br`).
3. Variáveis prontas, com senhas novas, em `dados/variaveis-vapt-sort.txt` (fora do repositório). Troque
   `<projeto>` pelo nome do projeto e cole o endereço interno do `vapt-db` em `DESPACHO_DB_ADMIN` na primeira subida.
4. A conta `developer` nasce sozinha na primeira subida (senha em `DESPACHO_DEV_SENHA`); por ela se criam as outras.
   Esqueceu a senha: ponha a senha nova em `DESPACHO_DEV_SENHA`, acrescente `DESPACHO_DEV_REDEFINIR=1`, faça o deploy,
   entre, e depois apague `DESPACHO_DEV_REDEFINIR` (senão toda subida redefine).
5. O APK Android é gerado para um endereço só: o de `despacho.imagoradiologia.cloud` foi guardado fora do
   repositório (`despacho-android/apk-antigo`). O do Vapt (`br.tec.sort.vapt`) se gera depois que o endereço novo
   estiver no ar, e vai para `public/Vapt.apk`; enquanto não existir, a página /instalar não oferece APK.

6. Envio por e-mail (dados de acesso, link do entregador, link de acompanhamento): as mesmas variáveis SMTP do site
   da Sort (`SMTP_HOST=smtp.hostinger.com`, `SMTP_PORTA=465`, `SMTP_SEGURO=true`, `SMTP_USUARIO`, `SMTP_SENHA_B64`,
   `SMTP_DE`). Copie do serviço do site da Sort no EasyPanel. Sem elas, o botão "Enviar por e-mail" avisa que não está
   configurado.

O passo a passo genérico continua abaixo.

O que precisa estar no ar para o entregador usar no celular: o servidor atrás de um endereço https e um banco
Postgres. Sem https o navegador do celular não libera a localização nem o aplicativo instalável.

## 1. Banco

O Despacho usa um Postgres só dele. No EasyPanel, dentro do projeto, crie um serviço do tipo **Postgres** (por
exemplo `despacho-db`). Não precisa abrir porta para fora nem rodar nada nele: o próprio servidor do Despacho
cria os papéis, o banco `despacho` e as tabelas na primeira subida.

Na aba de credenciais do serviço, anote o **endereço interno de conexão** (algo como
`postgres://postgres:<senha>@<projeto>_despacho-db:5432/<banco>`). Ele entra na variável `DESPACHO_DB_ADMIN`,
abaixo, e o trecho `<projeto>_despacho-db:5432` é o `<host do postgres>` das outras duas.

Escolha duas senhas novas, uma para cada papel (só letras e números, para não precisar de escape no endereço):
`despacho_dono` aplica as migrações e `despacho_app` é o papel do servidor, sujeito ao isolamento por conta.

Quem preferir preparar o banco à mão pode rodar `banco/producao/papeis.sql` como superusuário e deixar
`DESPACHO_DB_ADMIN` vazia.

## 2. Serviço

No EasyPanel, crie um serviço do tipo "App" apontando para o repositório, com build por `Dockerfile` (está na raiz).

| Variável | Valor |
|---|---|
| `PORT` | `3400` |
| `DESPACHO_DB_ADMIN` | o endereço interno de conexão do serviço Postgres. Só para a primeira subida: depois que o log mostrar `Banco "despacho" criado`, apague esta variável |
| `DESPACHO_DB_DONO` | `postgres://despacho_dono:<senha>@<host do postgres>:5432/despacho` |
| `DESPACHO_DB_APP` | `postgres://despacho_app:<senha>@<host do postgres>:5432/despacho` |
| `DESPACHO_MIGRAR` | `1` (aplica as migrações pendentes a cada subida) |
| `DESPACHO_SEGREDO` | texto longo e aleatório (assina a sessão do painel; sem ele o servidor não sobe em produção) |
| `DESPACHO_PROXY` | `1` (está atrás do proxy https do EasyPanel) |
| `DESPACHO_URL` | o endereço público, ex.: `https://despacho.seudominio.com.br` (vai nos links do entregador) |
| `DESPACHO_OSRM` | vazio (servidor público de rotas) ou o endereço de um OSRM próprio |
| `DESPACHO_FUSO` | vazio (`America/Fortaleza`) ou o fuso da operação: é nele que valem a hora de saída e o horário dos locais |

- Porta do serviço: `3400`. Verificação de saúde: `GET /saude`.
- Volume: monte um volume em `/app/dados` (fotos de comprovante). Sem volume, as fotos somem a cada publicação.
- Domínio: para começar serve o endereço que o EasyPanel dá ao serviço (aba Domínios, já com https). Para um
  endereço próprio, aponte um registro `A` para a VPS, cadastre o domínio no serviço (o EasyPanel emite o
  certificado) e troque `DESPACHO_URL`.

## 3. Primeira conta

Com o serviço no ar, abra o terminal do contêiner e rode:

```bash
node src/criar-conta.mjs imago "IMAGO"
```

O comando mostra a senha do painel uma única vez. Rodar de novo troca a senha.

## 4. Levar os dados que estão no computador

A campanha montada no computador (médicos, locais, pontos, rotas) está no banco local. Para levar:

```bash
# no computador
pg_dump --data-only --schema=despacho "postgres://despacho_dono:dev@localhost:5433/despacho" > despacho-dados.sql
# na VPS, depois de o servidor ter subido uma vez (tabelas criadas). O Postgres do EasyPanel só atende por dentro
# da VPS: para rodar isto do computador, exponha a porta do serviço Postgres durante a carga e feche em seguida.
psql "postgres://despacho_dono:<senha>@<host>:5432/despacho" < despacho-dados.sql
```

Depois disso a conta `imago` da VPS é a do computador (mesma senha). Não crie a conta antes de importar.

## 5. Conferência

1. `https://<endereço>/saude` responde `{"ok":true}`.
2. Entrar no painel; a bolinha ao lado do nome da conta fica verde (atualização ao vivo).
3. Liberar uma rota, abrir o link no celular, ligar "Compartilhar localização": o pino do entregador aparece no mapa.
4. No celular, o navegador oferece "Instalar" (ou "Adicionar à tela inicial").

## Limites desta versão

- Um servidor só: os avisos ao vivo ficam na memória do processo. Para rodar duas cópias, eles precisam passar
  pelo `NOTIFY` do Postgres.
- O servidor público de rotas (OSRM) serve para uma campanha. Para uso contínuo, suba um OSRM próprio com o
  mapa do Nordeste e aponte `DESPACHO_OSRM` para ele.
- Cópia de segurança do banco: incluir o banco `despacho` na mesma rotina do Bistroo.
