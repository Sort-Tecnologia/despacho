-- Endereço favorito: o local marcado aparece como atalho de um toque ao definir o endereço de qualquer entrega
-- (vários médicos no mesmo prédio, por exemplo). Vale para a conta inteira, em todas as operações.

-- migrate:up

ALTER TABLE despacho.locais ADD COLUMN favorito boolean NOT NULL DEFAULT false;

-- migrate:down

ALTER TABLE despacho.locais DROP COLUMN favorito;
