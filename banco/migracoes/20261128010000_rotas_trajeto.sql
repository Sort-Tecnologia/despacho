-- Trajeto por ruas da rota: a linha desenhada no mapa, os metros e os segundos de carro.
-- Calculado quando a rota é montada ou muda. `trajeto_fonte` diz de onde veio: 'ruas' (serviço de roteamento)
-- ou 'reta' (o serviço não respondeu; vale a estimativa em linha reta).

-- migrate:up

ALTER TABLE despacho.rotas
  ADD COLUMN trajeto jsonb,
  ADD COLUMN metros integer,
  ADD COLUMN segundos integer,
  ADD COLUMN trajeto_fonte text NOT NULL DEFAULT 'reta' CHECK (trajeto_fonte IN ('ruas', 'reta'));

-- migrate:down

ALTER TABLE despacho.rotas DROP COLUMN trajeto, DROP COLUMN metros, DROP COLUMN segundos, DROP COLUMN trajeto_fonte;
