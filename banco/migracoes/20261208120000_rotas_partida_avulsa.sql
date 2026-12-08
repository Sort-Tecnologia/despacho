-- Ponto de partida avulso por rota: um endereço, um ponto marcado no mapa ou a posição de quem sai. Em branco, a
-- rota sai do local marcado como partida da conta (o de sempre).

-- migrate:up

ALTER TABLE despacho.rotas ADD COLUMN partida_nome text;
ALTER TABLE despacho.rotas ADD COLUMN partida_lat double precision;
ALTER TABLE despacho.rotas ADD COLUMN partida_lng double precision;
ALTER TABLE despacho.rotas ADD CONSTRAINT rotas_partida_completa CHECK ((partida_lat IS NULL) = (partida_lng IS NULL));

-- migrate:down

ALTER TABLE despacho.rotas DROP CONSTRAINT rotas_partida_completa;
ALTER TABLE despacho.rotas DROP COLUMN partida_lng;
ALTER TABLE despacho.rotas DROP COLUMN partida_lat;
ALTER TABLE despacho.rotas DROP COLUMN partida_nome;
