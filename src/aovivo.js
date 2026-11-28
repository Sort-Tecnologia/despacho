// Avisos ao vivo para o painel: quando uma entrega é registrada, o entregador anda ou uma rota muda, quem está
// com o painel aberto fica sabendo na hora, sem recarregar. Um canal por conta, dentro do próprio servidor
// (vale para um servidor só; com mais de um, isto passa para o NOTIFY do Postgres).
import { EventEmitter } from 'node:events';

const canais = new EventEmitter();
canais.setMaxListeners(0);

/** Avisa quem está ouvindo a conta. `evento`: { tipo: 'desfecho' | 'posicao' | 'rotas', ... } */
export function publicar(contaId, evento) {
  canais.emit(contaId, { ...evento, em: new Date().toISOString() });
}

/** Ouve os avisos da conta. Devolve a função que para de ouvir. */
export function assinar(contaId, fn) {
  canais.on(contaId, fn);
  return () => canais.off(contaId, fn);
}
