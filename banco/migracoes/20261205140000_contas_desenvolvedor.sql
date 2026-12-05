-- Conta de desenvolvedor: além do próprio painel, cria contas para outros (empresa, restaurante) e gera senha nova
-- para quem esqueceu, pelo painel, sem terminal no servidor. A conta "developer" já nasce assim.

-- migrate:up

ALTER TABLE despacho.contas ADD COLUMN desenvolvedor boolean NOT NULL DEFAULT false;
UPDATE despacho.contas SET desenvolvedor = true WHERE slug = 'developer';

-- migrate:down

ALTER TABLE despacho.contas DROP COLUMN desenvolvedor;
