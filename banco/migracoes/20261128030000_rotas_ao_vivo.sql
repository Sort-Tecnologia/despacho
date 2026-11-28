-- Rota ao vivo: onde o entregador está e quanto tempo falta.
--   pernas          segundos de carro até cada parada com ponto, na ordem (vem do serviço de ruas)
--   iniciada_em     quando o entregador começou a mandar posição
--   posicao_*       última posição conhecida. Só a última: não se guarda o caminho percorrido, e ela é apagada
--                   quando a rota termina.

-- migrate:up

ALTER TABLE despacho.rotas
  ADD COLUMN pernas jsonb,
  ADD COLUMN iniciada_em timestamptz,
  ADD COLUMN posicao_lat double precision,
  ADD COLUMN posicao_lng double precision,
  ADD COLUMN posicao_precisao integer,
  ADD COLUMN posicao_em timestamptz;

-- migrate:down

ALTER TABLE despacho.rotas DROP COLUMN pernas, DROP COLUMN iniciada_em, DROP COLUMN posicao_lat, DROP COLUMN posicao_lng, DROP COLUMN posicao_precisao, DROP COLUMN posicao_em;
