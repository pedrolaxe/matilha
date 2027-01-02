// Portas só do app, para conviver com o pnpm dev (3100, 4100 e 5434). A da API entra no build do front.
export const WEB_PORT = 3110;
export const API_PORT = 4110;
export const PG_PORT = 5435;
// O mesmo endereço em que os servidores escutam: "localhost" também é ::1, onde outro programa poderia responder.
export const WEB_ORIGIN = `http://127.0.0.1:${WEB_PORT}`;
// Para onde o Matilha Pro leva uma empresa. A CLOUD_URL troca, para testes.
export const CLOUD_ORIGIN = new URL(process.env.CLOUD_URL || 'https://app.matilha.xyz').origin;
export const API_URL = `http://127.0.0.1:${API_PORT}/api`;
