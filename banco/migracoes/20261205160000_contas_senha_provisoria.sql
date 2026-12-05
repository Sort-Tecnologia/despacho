-- Senha provisória: a senha gerada pelo desenvolvedor (conta nova ou "Nova senha") vale só para o primeiro acesso;
-- ao entrar, a pessoa escolhe a própria senha. ultimo_acesso_em mostra ao desenvolvedor quem nunca entrou.
-- As contas que já existem e não são de desenvolvedor foram criadas pelo painel com senha gerada: ficam provisórias.

-- migrate:up

ALTER TABLE despacho.contas ADD COLUMN senha_provisoria boolean NOT NULL DEFAULT false;
ALTER TABLE despacho.contas ADD COLUMN ultimo_acesso_em timestamptz;
UPDATE despacho.contas SET senha_provisoria = true WHERE NOT desenvolvedor;

-- migrate:down

ALTER TABLE despacho.contas DROP COLUMN senha_provisoria;
ALTER TABLE despacho.contas DROP COLUMN ultimo_acesso_em;
