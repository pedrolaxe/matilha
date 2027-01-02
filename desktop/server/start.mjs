// Processo da API ou do front dentro do app. O "stop" vira um SIGTERM, para a API encerrar as filas direito.
import { Server } from 'node:net';
import { pathToFileURL } from 'node:url';

process.parentPort?.on('message', ({ data }) => {
  if (data !== 'stop') return;
  // Ficariam abertas, segurando o processo: a conexão que acaba o pedido depois disto e a que a janela abriu de
  // reserva, sem pedir nada (o Node não a conta como ociosa).
  setInterval(() => {
    for (const server of servers) server.closeIdleConnections?.();
    for (const socket of sockets) if (!socket.bytesRead) socket.destroy();
  }, 100).unref();
  if (!process.emit('SIGTERM', 'SIGTERM')) process.exit(0);
});
// Avisa o app de que a porta é mesmo deste processo: responder nela, qualquer programa responde.
const { listen } = Server.prototype;
const servers = new Set();
const sockets = new Set();
Server.prototype.listen = function (...args) {
  servers.add(this);
  this.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  this.once('listening', () => process.parentPort?.postMessage({ listening: this.address()?.port }));
  return listen.apply(this, args);
};
// O servidor do Next muda para a pasta dele, o que não existe dentro do server.asar; os caminhos dele já são completos.
process.chdir = () => undefined;
await import(pathToFileURL(process.argv[2]).href);
