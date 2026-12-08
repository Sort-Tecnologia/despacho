-- Usuários dentro de uma conta: várias pessoas trabalham nos mesmos dados (operações, locais, entregas, rotas),
-- cada uma com o próprio login e senha. Os dados continuam sendo da conta (RLS por conta, como sempre); o usuário
-- só diz quem está mexendo.
--
-- Papéis: 'administrador' (gerencia os usuários da própria conta) e 'operador' (usa o painel). O desenvolvedor
-- continua sendo uma marca da conta (contas.desenvolvedor), separada.
--
-- Compatibilidade: o login que cada conta tinha vira o usuário "principal" (login = identificador da conta,
-- administrador, mesma senha). Um gatilho cria o principal em toda conta nova e acompanha a senha da conta
-- quando ela muda pelos caminhos antigos (comando criar-conta, "nova senha" do desenvolvedor, redefinição do
-- developer pelo EasyPanel). Assim nada do que cria ou mexe em contas precisa mudar.
--
-- Registro de alterações: quem fez o quê (importar lista, editar local, montar e liberar rotas...), por conta.

-- migrate:up

CREATE TABLE despacho.usuarios (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conta_id         uuid NOT NULL REFERENCES despacho.contas(id) ON DELETE CASCADE,
  login            text NOT NULL CHECK (login ~ '^[a-z0-9._-]{2,40}$'),
  nome             text NOT NULL,
  senha_hash       text NOT NULL,
  senha_provisoria boolean NOT NULL DEFAULT false,
  papel            text NOT NULL DEFAULT 'operador' CHECK (papel IN ('administrador', 'operador')),
  principal        boolean NOT NULL DEFAULT false,
  ativo            boolean NOT NULL DEFAULT true,
  ultimo_acesso_em timestamptz,
  criado_em        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, login)
);
CREATE UNIQUE INDEX usuarios_um_principal ON despacho.usuarios (conta_id) WHERE principal;
GRANT SELECT, INSERT, UPDATE, DELETE ON despacho.usuarios TO despacho_app;

INSERT INTO despacho.usuarios (conta_id, login, nome, senha_hash, senha_provisoria, papel, principal, ultimo_acesso_em)
SELECT id, slug, nome, senha_hash, senha_provisoria, 'administrador', true, ultimo_acesso_em FROM despacho.contas;

CREATE FUNCTION despacho.contas_usuario_principal() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO despacho.usuarios (conta_id, login, nome, senha_hash, senha_provisoria, papel, principal)
    VALUES (NEW.id, NEW.slug, NEW.nome, NEW.senha_hash, NEW.senha_provisoria, 'administrador', true);
  ELSIF NEW.senha_hash IS DISTINCT FROM OLD.senha_hash OR NEW.senha_provisoria IS DISTINCT FROM OLD.senha_provisoria OR NEW.slug IS DISTINCT FROM OLD.slug THEN
    -- senha da conta mudou pelos caminhos antigos: vale para o principal, que volta a entrar mesmo se estava desativado
    UPDATE despacho.usuarios
       SET senha_hash = NEW.senha_hash, senha_provisoria = NEW.senha_provisoria, login = NEW.slug, ativo = true
     WHERE conta_id = NEW.id AND principal;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER contas_usuario_principal AFTER INSERT OR UPDATE ON despacho.contas
  FOR EACH ROW EXECUTE FUNCTION despacho.contas_usuario_principal();

CREATE TABLE despacho.alteracoes (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id   uuid NOT NULL DEFAULT despacho.conta_atual() REFERENCES despacho.contas(id) ON DELETE CASCADE,
  usuario_id uuid REFERENCES despacho.usuarios(id) ON DELETE SET NULL,
  usuario    text NOT NULL DEFAULT '',   -- nome na hora (fica mesmo se o usuário for apagado)
  acao       text NOT NULL,
  detalhe    jsonb NOT NULL DEFAULT '{}'::jsonb,
  em         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alteracoes_recentes ON despacho.alteracoes (conta_id, em DESC);
SELECT despacho.isolar('despacho.alteracoes');
GRANT SELECT, INSERT ON despacho.alteracoes TO despacho_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA despacho TO despacho_app;

-- migrate:down

DROP TABLE despacho.alteracoes;
DROP TRIGGER contas_usuario_principal ON despacho.contas;
DROP FUNCTION despacho.contas_usuario_principal();
DROP TABLE despacho.usuarios;
