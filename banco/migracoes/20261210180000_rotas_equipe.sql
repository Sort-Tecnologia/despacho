-- Rota da equipe: em vez de pertencer a um entregador, aparece no aplicativo de todos os entregadores ativos (eles
-- entregam juntos). Cada registro de entrega fica com o nome de quem registrou, e é por ele que o desempenho conta.

-- migrate:up

ALTER TABLE despacho.rotas ADD COLUMN equipe boolean NOT NULL DEFAULT false;

-- migrate:down

ALTER TABLE despacho.rotas DROP COLUMN equipe;
