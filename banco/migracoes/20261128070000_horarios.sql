-- Horário de recebimento de cada local e hora de saída de cada rota.
--   locais.horarios  períodos em que o local recebe, em minutos desde a meia-noite: [[480, 720], [840, 1080]]
--                    (das 8h às 12h e das 14h às 18h). Até dois períodos. Vazio = recebe a qualquer hora.
--   rotas.saida_min  hora em que a rota sai, em minutos desde a meia-noite (padrão 8h). Com ela a previsão de
--                    chegada vira hora de relógio e a ordem das paradas respeita o horário de cada local.

-- migrate:up

ALTER TABLE despacho.locais ADD COLUMN horarios jsonb NOT NULL DEFAULT '[]';
ALTER TABLE despacho.rotas ADD COLUMN saida_min integer NOT NULL DEFAULT 480 CHECK (saida_min BETWEEN 0 AND 1439);

-- migrate:down

ALTER TABLE despacho.locais DROP COLUMN horarios;
ALTER TABLE despacho.rotas DROP COLUMN saida_min;
