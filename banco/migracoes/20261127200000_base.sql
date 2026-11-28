-- Base do Despacho. Roda como despacho_dono. O servidor conecta como despacho_app, sujeito ao isolamento por conta.
-- Mesmo molde do Bistroo: toda tabela de dados tem conta_id e RLS forçado; o servidor abre cada transação com
--   SELECT set_config('despacho.conta_id', '<uuid>', true);
-- Sem isso, consultas voltam vazias e INSERT falha.

-- migrate:up

CREATE SCHEMA despacho;
REVOKE ALL ON SCHEMA despacho FROM PUBLIC;
GRANT USAGE ON SCHEMA despacho TO despacho_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA despacho GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO despacho_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA despacho GRANT USAGE, SELECT ON SEQUENCES TO despacho_app;

CREATE FUNCTION despacho.conta_atual() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('despacho.conta_id', true), '')::uuid $$;
GRANT EXECUTE ON FUNCTION despacho.conta_atual() TO despacho_app;

CREATE FUNCTION despacho.tocar_atualizado_em() RETURNS trigger
  LANGUAGE plpgsql
  AS $$ BEGIN NEW.atualizado_em := now(); RETURN NEW; END $$;

-- Aplica o isolamento numa tabela: RLS ligado e forçado, política única por conta.
CREATE FUNCTION despacho.isolar(tabela regclass) RETURNS void
  LANGUAGE plpgsql
  AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tabela);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tabela);
  EXECUTE format(
    'CREATE POLICY isolamento ON %s USING (conta_id = despacho.conta_atual()) WITH CHECK (conta_id = despacho.conta_atual())',
    tabela);
END $$;

-- ── Plataforma (sem RLS: o servidor consulta antes de saber a conta) ─────────

-- Quem usa o sistema: a IMAGO, um restaurante do Bistroo, etc.
CREATE TABLE despacho.contas (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug          text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,40}$'),
  nome          text NOT NULL,
  senha_hash    text NOT NULL,                 -- senha do painel (scrypt)
  chave_api_hash text UNIQUE,                  -- chave da API de integração (sha256), opcional
  criado_em     timestamptz NOT NULL DEFAULT now()
);

-- Link do entregador: o endereço carrega um código; aqui fica só o resumo dele.
CREATE TABLE despacho.links (
  token_hash  text PRIMARY KEY,
  conta_id    uuid NOT NULL REFERENCES despacho.contas(id) ON DELETE CASCADE,
  rota_id     bigint NOT NULL,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  revogado_em timestamptz
);
CREATE INDEX links_rota ON despacho.links (conta_id, rota_id);

-- ── Dados da conta ──────────────────────────────────────────────────────────

-- Operação: uma campanha planejada (vinhos de 2026) ou um fluxo contínuo (pedidos do dia de um restaurante).
CREATE TABLE despacho.operacoes (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id   uuid NOT NULL DEFAULT despacho.conta_atual() REFERENCES despacho.contas(id) ON DELETE CASCADE,
  nome       text NOT NULL,
  tipo       text NOT NULL DEFAULT 'campanha' CHECK (tipo IN ('campanha', 'continua')),
  estado     text NOT NULL DEFAULT 'aberta' CHECK (estado IN ('aberta', 'encerrada')),
  criado_em  timestamptz NOT NULL DEFAULT now()
);
SELECT despacho.isolar('despacho.operacoes');

-- Local de entrega: um prédio, clínica ou endereço. Vários destinatários podem receber no mesmo local.
CREATE TABLE despacho.locais (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id    uuid NOT NULL DEFAULT despacho.conta_atual() REFERENCES despacho.contas(id) ON DELETE CASCADE,
  nome        text NOT NULL,
  chave       text NOT NULL,                   -- nome normalizado, para não cadastrar o mesmo local duas vezes
  endereco    text NOT NULL DEFAULT '',
  cidade      text NOT NULL DEFAULT '',
  lat         double precision,
  lng         double precision,
  observacao  text NOT NULL DEFAULT '',
  partida     boolean NOT NULL DEFAULT false,  -- ponto de onde as rotas saem
  criado_em   timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, chave),
  CHECK ((lat IS NULL) = (lng IS NULL))
);
CREATE TRIGGER locais_tocar BEFORE UPDATE ON despacho.locais FOR EACH ROW EXECUTE FUNCTION despacho.tocar_atualizado_em();
SELECT despacho.isolar('despacho.locais');

-- Quem recebe. `documento` é a identificação estável (CRM do médico, telefone do cliente do restaurante).
CREATE TABLE despacho.destinatarios (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id    uuid NOT NULL DEFAULT despacho.conta_atual() REFERENCES despacho.contas(id) ON DELETE CASCADE,
  nome        text NOT NULL,
  chave       text NOT NULL,                   -- nome normalizado
  documento   text NOT NULL DEFAULT '',
  telefone    text NOT NULL DEFAULT '',
  situacao    text NOT NULL DEFAULT 'ativo' CHECK (situacao IN ('ativo', 'nao_atende')),
  observacao  text NOT NULL DEFAULT '',
  criado_em   timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX destinatarios_chave ON despacho.destinatarios (conta_id, chave);
CREATE UNIQUE INDEX destinatarios_documento ON despacho.destinatarios (conta_id, documento) WHERE documento <> '';
CREATE TRIGGER destinatarios_tocar BEFORE UPDATE ON despacho.destinatarios FOR EACH ROW EXECUTE FUNCTION despacho.tocar_atualizado_em();
SELECT despacho.isolar('despacho.destinatarios');

-- Onde cada destinatário recebe. É a memória que passa de um ano para o outro:
--   confirmado  alguém confirmou (ou uma entrega chegou lá) neste ciclo
--   herdado     veio de uma lista anterior e ninguém conferiu ainda
--   falhou      uma entrega bateu lá e a pessoa não estava mais nesse endereço
CREATE TABLE despacho.enderecos (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id        uuid NOT NULL DEFAULT despacho.conta_atual() REFERENCES despacho.contas(id) ON DELETE CASCADE,
  destinatario_id bigint NOT NULL REFERENCES despacho.destinatarios(id) ON DELETE CASCADE,
  local_id        bigint NOT NULL REFERENCES despacho.locais(id) ON DELETE CASCADE,
  complemento     text NOT NULL DEFAULT '',    -- andar, sala, "entregar na recepção"
  estado          text NOT NULL DEFAULT 'herdado' CHECK (estado IN ('confirmado', 'herdado', 'falhou')),
  confirmado_em   timestamptz,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, destinatario_id, local_id)
);
CREATE INDEX enderecos_local ON despacho.enderecos (conta_id, local_id);
SELECT despacho.isolar('despacho.enderecos');

CREATE TABLE despacho.entregadores (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id  uuid NOT NULL DEFAULT despacho.conta_atual() REFERENCES despacho.contas(id) ON DELETE CASCADE,
  nome      text NOT NULL,
  telefone  text NOT NULL DEFAULT '',
  ativo     boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now()
);
SELECT despacho.isolar('despacho.entregadores');

CREATE TABLE despacho.rotas (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id      uuid NOT NULL DEFAULT despacho.conta_atual() REFERENCES despacho.contas(id) ON DELETE CASCADE,
  operacao_id   bigint NOT NULL REFERENCES despacho.operacoes(id) ON DELETE CASCADE,
  nome          text NOT NULL,
  dia           date NOT NULL,
  entregador_id bigint REFERENCES despacho.entregadores(id) ON DELETE SET NULL,
  estado        text NOT NULL DEFAULT 'montando' CHECK (estado IN ('montando', 'liberada', 'concluida')),
  criado_em     timestamptz NOT NULL DEFAULT now()
);
SELECT despacho.isolar('despacho.rotas');

-- Paradas da rota, na ordem de visita. Uma parada é um local; as entregas daquele local vão juntas.
CREATE TABLE despacho.paradas (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id  uuid NOT NULL DEFAULT despacho.conta_atual() REFERENCES despacho.contas(id) ON DELETE CASCADE,
  rota_id   bigint NOT NULL REFERENCES despacho.rotas(id) ON DELETE CASCADE,
  local_id  bigint NOT NULL REFERENCES despacho.locais(id) ON DELETE CASCADE,
  ordem     integer NOT NULL,
  UNIQUE (conta_id, rota_id, local_id)
);
SELECT despacho.isolar('despacho.paradas');

-- A entrega em si: um destinatário, numa operação, num local.
--   pendente   ainda não saiu (ou voltou de uma tentativa)
--   em_rota    está numa rota
--   entregue   chegou
--   falhou     não vai mais ser entregue nesta operação (recusou, não atende mais)
--   cancelada  tirada da lista por quem gerencia
CREATE TABLE despacho.entregas (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id        uuid NOT NULL DEFAULT despacho.conta_atual() REFERENCES despacho.contas(id) ON DELETE CASCADE,
  operacao_id     bigint NOT NULL REFERENCES despacho.operacoes(id) ON DELETE CASCADE,
  destinatario_id bigint NOT NULL REFERENCES despacho.destinatarios(id) ON DELETE CASCADE,
  local_id        bigint REFERENCES despacho.locais(id) ON DELETE SET NULL,
  complemento     text NOT NULL DEFAULT '',
  descricao       text NOT NULL DEFAULT '',    -- o que vai (ex.: "1 garrafa de vinho", itens do pedido)
  quantidade      integer NOT NULL DEFAULT 1 CHECK (quantidade > 0),
  posicao         integer,                     -- posição no ranking que gerou a lista (quando houver)
  pontos          integer,                     -- número que ordenou a lista (exames solicitados no ano)
  origem          text NOT NULL DEFAULT '',    -- "Mantido da lista de 2025", "Novo em 2026", "API"
  ref_externa     text NOT NULL DEFAULT '',    -- número do pedido em outro sistema
  estado          text NOT NULL DEFAULT 'pendente' CHECK (estado IN ('pendente', 'em_rota', 'entregue', 'falhou', 'cancelada')),
  rota_id         bigint REFERENCES despacho.rotas(id) ON DELETE SET NULL,
  desfecho        text CHECK (desfecho IN ('entregue', 'ausente', 'local_fechado', 'mudou_endereco', 'nao_atende_mais', 'recusou')),
  recebido_por    text NOT NULL DEFAULT '',
  foto            text NOT NULL DEFAULT '',    -- nome do arquivo do comprovante
  observacao      text NOT NULL DEFAULT '',
  tentativas      integer NOT NULL DEFAULT 0,
  entregue_em     timestamptz,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now()
);
-- Numa campanha cada destinatário entra uma vez (quem garante é a importação); num fluxo contínuo o mesmo
-- cliente pode ter vários pedidos, por isso não há UNIQUE aqui.
CREATE INDEX entregas_operacao ON despacho.entregas (conta_id, operacao_id, estado);
CREATE INDEX entregas_destinatario ON despacho.entregas (conta_id, operacao_id, destinatario_id);
CREATE INDEX entregas_rota ON despacho.entregas (conta_id, rota_id);
CREATE UNIQUE INDEX entregas_ref ON despacho.entregas (conta_id, ref_externa) WHERE ref_externa <> '';
CREATE TRIGGER entregas_tocar BEFORE UPDATE ON despacho.entregas FOR EACH ROW EXECUTE FUNCTION despacho.tocar_atualizado_em();
SELECT despacho.isolar('despacho.entregas');

-- Histórico: cada tentativa e cada mudança relevante de uma entrega.
CREATE TABLE despacho.eventos (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id   uuid NOT NULL DEFAULT despacho.conta_atual() REFERENCES despacho.contas(id) ON DELETE CASCADE,
  entrega_id bigint NOT NULL REFERENCES despacho.entregas(id) ON DELETE CASCADE,
  rota_id    bigint,
  tipo       text NOT NULL,                    -- desfecho, mudanca_local, confirmacao...
  detalhe    jsonb NOT NULL DEFAULT '{}',
  autor      text NOT NULL DEFAULT '',         -- "painel" ou o nome do entregador
  em         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX eventos_entrega ON despacho.eventos (conta_id, entrega_id);
SELECT despacho.isolar('despacho.eventos');

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA despacho TO despacho_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA despacho TO despacho_app;

-- migrate:down

DROP SCHEMA despacho CASCADE;
