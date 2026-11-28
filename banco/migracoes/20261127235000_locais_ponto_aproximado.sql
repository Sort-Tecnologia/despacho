-- Ponto aproximado: a coordenada do local é só uma estimativa (meio da rua, prédio vizinho, bairro).
-- Serve para ordenar a rota. O link de navegação do entregador usa o endereço escrito, não a coordenada.

-- migrate:up

ALTER TABLE despacho.locais ADD COLUMN ponto_aproximado boolean NOT NULL DEFAULT false;

-- migrate:down

ALTER TABLE despacho.locais DROP COLUMN ponto_aproximado;
