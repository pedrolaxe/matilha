// Processo da API ou do front dentro do app. O "stop" vira um SIGTERM, para a API encerrar as filas direito.
import { pathToFileURL } from 'node:url';

process.parentPort?.on('message', ({ data }) => {
  if (data !== 'stop') return;
  if (!process.emit('SIGTERM', 'SIGTERM')) process.exit(0);
});
// O servidor do Next muda para a pasta dele, o que não existe dentro do server.asar; os caminhos dele já são completos.
process.chdir = () => undefined;
await import(pathToFileURL(process.argv[2]).href);
