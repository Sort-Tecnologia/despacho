-- Assinatura de quem recebeu: desenhada com o dedo no celular do entregador, guardada como imagem PNG na pasta de
-- arquivos da conta (como a foto). Aqui fica só o nome do arquivo; em branco, a entrega foi registrada sem assinatura.

-- migrate:up

ALTER TABLE despacho.entregas ADD COLUMN assinatura text NOT NULL DEFAULT '';

-- migrate:down

ALTER TABLE despacho.entregas DROP COLUMN assinatura;
