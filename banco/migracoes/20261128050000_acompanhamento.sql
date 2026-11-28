-- Link de acompanhamento: quem recebe abre um endereço com um código e vê onde está a entrega, sem senha.
-- Como nos links do entregador, aqui fica só o resumo do código. Tabela de plataforma (sem RLS): o servidor
-- consulta antes de saber a conta.

-- migrate:up

CREATE TABLE despacho.acompanhamentos (
  token_hash text PRIMARY KEY,
  conta_id   uuid NOT NULL REFERENCES despacho.contas(id) ON DELETE CASCADE,
  entrega_id bigint NOT NULL,
  criado_em  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX acompanhamentos_entrega ON despacho.acompanhamentos (conta_id, entrega_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON despacho.acompanhamentos TO despacho_app;

-- migrate:down

DROP TABLE despacho.acompanhamentos;
