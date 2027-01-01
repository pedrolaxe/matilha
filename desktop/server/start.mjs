// Processo da API ou do front dentro do app. O "stop" vira um SIGTERM, para a API encerrar as filas direito.
import { Server } from 'node:net';
import { pathToFileURL } from 'node:url';

process.parentPort?.on('message', ({ data }) => {
  if (data !== 'stop') return;
  if (!process.emit('SIGTERM', 'SIGTERM')) process.exit(0);
});
// Avisa o app de que a porta é mesmo deste processo: responder nela, qualquer programa responde.
const { listen } = Server.prototype;
Server.prototype.listen = function (...args) {
  this.once('listening', () => process.parentPort?.postMessage({ listening: this.address()?.port }));
  return listen.apply(this, args);
};
// O servidor do Next muda para a pasta dele, o que não existe dentro do server.asar; os caminhos dele já são completos.
process.chdir = () => undefined;
await import(pathToFileURL(process.argv[2]).href);
