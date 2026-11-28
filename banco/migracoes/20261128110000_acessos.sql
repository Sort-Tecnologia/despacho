-- Acesso do entregador ao aplicativo: um link só dele (/m/<código>), que mostra as rotas liberadas para ele e
-- pode ser instalado no celular. Diferente do link de uma rota, não muda a cada rota.
-- Tabela de plataforma (sem RLS): o servidor consulta antes de saber a conta. O código fica guardado como é,
-- para o painel poder mostrar o link de novo sem ter de trocá-lo (trocar derruba o aplicativo já instalado).

-- migrate:up

CREATE TABLE despacho.acessos (
  codigo        text PRIMARY KEY,
  conta_id      uuid NOT NULL REFERENCES despacho.contas(id) ON DELETE CASCADE,
  entregador_id bigint NOT NULL,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  revogado_em   timestamptz
);
CREATE INDEX acessos_entregador ON despacho.acessos (conta_id, entregador_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON despacho.acessos TO despacho_app;

-- migrate:down

DROP TABLE despacho.acessos;
