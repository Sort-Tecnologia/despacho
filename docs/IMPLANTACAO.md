# Publicar o Despacho (EasyPanel, com https)

O que precisa estar no ar para o entregador usar no celular: o servidor atrás de um endereço https e um banco
Postgres. Sem https o navegador do celular não libera a localização nem o aplicativo instalável.

## 1. Banco

No Postgres da VPS (pode ser o mesmo servidor do Bistroo; o Despacho usa um banco próprio, `despacho`):

1. Abra `banco/producao/papeis.sql`, troque as duas senhas e rode como superusuário (`psql -f`).
2. Guarde as senhas: elas entram nas variáveis do serviço, abaixo.

As tabelas são criadas pelo próprio servidor na primeira subida (`DESPACHO_MIGRAR=1`).

## 2. Serviço

No EasyPanel, crie um serviço do tipo "App" apontando para o repositório, com build por `Dockerfile` (está na raiz).

| Variável | Valor |
|---|---|
| `PORT` | `3400` |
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
- Domínio: aponte um registro `A` para a VPS e ative o https no EasyPanel (Let's Encrypt).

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
# na VPS, depois de o servidor ter subido uma vez (tabelas criadas)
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
