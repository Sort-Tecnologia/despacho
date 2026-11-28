-- Papéis e banco do Despacho na VPS. Roda UMA vez, como superusuário do Postgres, trocando as duas senhas.
-- As senhas ficam só nas variáveis do serviço (EasyPanel); nunca no repositório.
--   despacho_dono  dono do banco: aplica as migrações
--   despacho_app   papel do servidor: sujeito ao isolamento por conta (RLS)

CREATE ROLE despacho_dono LOGIN NOBYPASSRLS PASSWORD 'TROQUE-SENHA-DO-DONO';
CREATE ROLE despacho_app  LOGIN NOBYPASSRLS PASSWORD 'TROQUE-SENHA-DO-APP';
CREATE DATABASE despacho OWNER despacho_dono;
REVOKE ALL ON DATABASE despacho FROM PUBLIC;
GRANT CONNECT ON DATABASE despacho TO despacho_app;
ALTER ROLE despacho_app SET statement_timeout = '15s';
ALTER ROLE despacho_app SET idle_in_transaction_session_timeout = '30s';
