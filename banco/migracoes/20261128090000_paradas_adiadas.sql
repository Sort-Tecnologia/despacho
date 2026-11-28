-- Parada deixada para depois pelo entregador (chegou e o local estava fechado, volta mais tarde na mesma rota).
-- Enquanto a marca existe, a parada fica no fim da rota em qualquer reordenação. Guarda quando foi adiada.

-- migrate:up

ALTER TABLE despacho.paradas ADD COLUMN adiada_em timestamptz;

-- migrate:down

ALTER TABLE despacho.paradas DROP COLUMN adiada_em;
