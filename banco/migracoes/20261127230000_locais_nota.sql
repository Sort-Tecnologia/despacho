-- Anotação interna do local: de onde veio o endereço, o que falta conferir. Aparece só no painel;
-- `observacao` continua sendo o recado que o entregador lê.

-- migrate:up

ALTER TABLE despacho.locais ADD COLUMN nota text NOT NULL DEFAULT '';

-- migrate:down

ALTER TABLE despacho.locais DROP COLUMN nota;
