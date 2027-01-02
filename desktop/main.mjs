// App da Matilha para Windows: liga o Postgres embutido, a API e o front, e mostra a janela.
// Fechar a janela deixa tudo ligado na bandeja, senão as rotinas dos agentes parariam.
import { BrowserWindow, Menu, Notification, Tray, app, dialog, ipcMain, nativeImage, session, shell, utilityProcess } from 'electron';
import { randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { backupToday } from './backup.mjs';
import { API_PORT, API_URL, CLOUD_ORIGIN, PG_PORT, WEB_ORIGIN, WEB_PORT } from './ports.mjs';

const SERVER = app.isPackaged ? join(process.resourcesPath, 'server.asar') : join(import.meta.dirname, 'build/server');
const HOME = process.env.MATILHA_APP_HOME || join(homedir(), '.matilha', 'app');
const SETUP = join(import.meta.dirname, 'setup.html');
const ICON = join(import.meta.dirname, 'assets/icon.png');
/** Existe quando a janela deve abrir na nuvem. */
const USE_CLOUD = join(HOME, 'usar-nuvem');
const HIDDEN = '--hidden';
const LOG_BYTES = 5 * 1024 * 1024;
const START_MS = 90_000;
const BACKUP_CHECK_MS = 60 * 60 * 1000;

const fromServer = (file) => import(pathToFileURL(join(SERVER, file)).href);

let window;
let tray;
let log;
let postgres;
let page = { file: SETUP };
let ready = false;
let quitting = false;
const children = new Map();

// ───────────── Configuração ─────────────

/**
 * Senhas e chaves deste computador, criadas na primeira vez. Quem usa a Harness Central põe também, à mão,
 * `"harness": { "plansDir": "pasta dos planos", "tenants": "slugs, separados por vírgula" }`.
 */
function loadConfig() {
  const file = join(HOME, 'config.json');
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  if (existsSync(join(HOME, 'postgres'))) throw new Error(`Falta o ${file}, com as chaves deste banco. Recupere esse arquivo para abrir a Matilha.`);
  const secret = () => randomBytes(32).toString('hex');
  const config = { databasePassword: secret(), jwtSecret: secret(), encryptionKey: secret() };
  writeFileSync(`${file}.novo`, JSON.stringify(config, null, 2), { mode: 0o600 });
  renameSync(`${file}.novo`, file);
  return config;
}

function serverEnv(config) {
  const env = {
    DATABASE_URL: `postgresql://matilha:${config.databasePassword}@127.0.0.1:${PG_PORT}/matilha`,
    LOCAL_POSTGRES: 'true',
    MATILHA_HOME: HOME,
  };
  Object.assign(process.env, env); // o local-pg.mjs lê daqui
  return {
    ...process.env,
    NODE_ENV: 'production',
    NO_COLOR: '1',
    REDIS_URL: '',
    JWT_SECRET: config.jwtSecret,
    APP_ENCRYPTION_KEY: config.encryptionKey,
    API_PORT: String(API_PORT),
    API_HOST: '127.0.0.1',
    WEB_ORIGIN,
    CLOUD_URL: CLOUD_ORIGIN,
    ...(config.harness && { HARNESS_PLANS_DIR: config.harness.plansDir, HARNESS_TENANTS: config.harness.tenants }),
  };
}

function openLog() {
  const file = join(HOME, 'matilha.log');
  if (existsSync(file) && statSync(file).size > LOG_BYTES) renameSync(file, `${file}.1`);
  log = createWriteStream(file, { flags: 'a' });
  log.write(`\n${new Date().toISOString()} Matilha ${app.getVersion()}\n`);
}

// ───────────── Servidores ─────────────

/** Liga a API ou o front e espera o próprio processo avisar que abriu a porta. */
function launch(name, entry, port, env) {
  const child = utilityProcess.fork(join(SERVER, 'api/desktop/start.mjs'), [join(SERVER, entry)], {
    cwd: HOME,
    env,
    serviceName: `Matilha ${name}`,
    stdio: 'pipe',
  });
  child.stdout.on('data', (data) => log.write(data));
  child.stderr.on('data', (data) => log.write(data));
  const exited = new Promise((done) => child.once('exit', done));
  children.set(name, { child, exited });
  void exited.then((code) => {
    children.delete(name);
    log.write(`${new Date().toISOString()} ${name} saiu (${code})\n`);
    if (!quitting) fail(new Error(`A parte "${name}" da Matilha parou de repente.`));
  });
  return new Promise((done) => {
    child.on('message', (message) => {
      if (message?.listening === port) done();
    });
  });
}

async function waitFor(url) {
  for (const until = Date.now() + START_MS; Date.now() < until && !quitting; await sleep(250)) {
    try {
      await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
      return;
    } catch {
      // ainda subindo
    }
  }
  if (!quitting) throw new Error(`Não houve resposta em ${url}.`);
}

async function stopAll() {
  await Promise.all(
    [...children.values()].map(async ({ child, exited }) => {
      child.postMessage('stop');
      await Promise.race([exited, sleep(8000)]);
      child.kill();
    }),
  );
  await postgres?.stop();
}

function fail(error) {
  if (quitting) return;
  log?.write(`${new Date().toISOString()} ERRO ${error.stack ?? error}\n`);
  dialog.showErrorBox('A Matilha não conseguiu continuar', `${error.message}\n\nDetalhes em ${join(HOME, 'matilha.log')}`);
  app.quit();
}

// ───────────── Backup ─────────────

/** Um por dia, com o app ligado: confere ao abrir e de hora em hora. Falhar não derruba a Matilha, mas avisa. */
async function keepBackups(env) {
  const { checkFile, defaultBackupDir, exportDatabase, keyIdOf } = await fromServer('api/dist/backup/database-dump.js');
  // Com outra pasta de dados (testes), os backups ficam nela, e não junto dos de verdade.
  const dir = process.env.BACKUP_DIR || (process.env.MATILHA_APP_HOME ? join(HOME, 'db') : defaultBackupDir());
  const write = async (file) => {
    await exportDatabase(env.DATABASE_URL, file, { keyId: keyIdOf(env.APP_ENCRYPTION_KEY) });
    await checkFile(file); // relê tudo: pega arquivo cortado no meio
  };
  let warned = false;
  while (!quitting) {
    try {
      const file = await backupToday({ dir, write });
      if (file) log.write(`${new Date().toISOString()} backup: ${file}\n`);
      warned = false;
    } catch (error) {
      if (quitting) return;
      log.write(`${new Date().toISOString()} backup falhou: ${error.stack}\n`);
      if (!warned) new Notification({ title: 'O backup de hoje falhou', body: `A Matilha tenta de novo em uma hora. Detalhes em ${join(HOME, 'matilha.log')}`, icon: ICON }).show();
      warned = true;
    }
    await sleep(BACKUP_CHECK_MS, undefined, { ref: false });
  }
}

// ───────────── Janela e bandeja ─────────────

function show() {
  if (!window) {
    window = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 420,
      minHeight: 480,
      icon: ICON,
      backgroundColor: '#13110f',
      autoHideMenuBar: true,
      webPreferences: { preload: join(import.meta.dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    // Links de fora abrem no navegador; a janela só mostra a Matilha.
    window.webContents.setWindowOpenHandler(({ url }) => {
      openOutside(url);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
      // Cada uma só navega dentro de si: a página da nuvem não leva à deste computador, nem o contrário.
      const { origin } = new URL(url);
      if ([WEB_ORIGIN, CLOUD_ORIGIN].includes(origin) && origin === new URL(window.webContents.getURL()).origin) return;
      event.preventDefault();
      openOutside(url);
    });
    window.on('close', (event) => {
      if (quitting || !ready) return;
      event.preventDefault();
      window.hide();
      hintTray();
    });
    window.on('closed', () => (window = undefined));
    open(page);
  }
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function openOutside(url) {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
}

function open(target) {
  page = target;
  if (!window) return;
  const loading = target.url ? window.loadURL(target.url) : window.loadFile(target.file, { hash: target.hash });
  loading.catch((error) => {
    log?.write(`janela: ${error.message}\n`); // navegação trocada no meio também cai aqui
    if (error.code !== 'ERR_ABORTED' && target === page && target.url?.startsWith(`${CLOUD_ORIGIN}/`)) void cloudFailed(target);
  });
}

// ───────────── Nuvem ─────────────

/** Troca a janela entre a empresa na nuvem e a deste computador, e lembra da escolha. */
function useCloud(on, url = `${CLOUD_ORIGIN}/`) {
  if (on) writeFileSync(USE_CLOUD, '');
  else rmSync(USE_CLOUD, { force: true });
  updateTray();
  open({ url: on ? url : WEB_ORIGIN });
}

async function cloudFailed(target) {
  if (!window || quitting) return;
  const { response } = await dialog.showMessageBox(window, {
    type: 'warning',
    title: 'Matilha',
    message: 'Não deu para abrir a nuvem',
    detail: 'Confira a internet e tente de novo.',
    buttons: ['Tentar de novo', 'Usar a deste computador'],
    cancelId: 0,
  });
  if (target !== page || quitting) return;
  if (response === 1) useCloud(false);
  else open({ ...target });
}

/** Uma vez só: avisa que fechar não desliga. */
function hintTray() {
  const seen = join(HOME, 'aviso-bandeja');
  if (existsSync(seen)) return;
  writeFileSync(seen, '');
  new Notification({ title: 'A Matilha continua ligada', body: 'As rotinas seguem rodando. Para sair, use o ícone perto do relógio.', icon: ICON }).show();
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 32, height: 32, quality: 'best' }));
  tray.setToolTip('Matilha');
  updateTray();
  tray.on('click', show);
}

function updateTray() {
  const cloud = existsSync(USE_CLOUD);
  const change = { label: cloud ? 'Usar a Matilha deste computador' : 'Usar a Matilha da nuvem', enabled: ready, click: () => (useCloud(!cloud), show()) };
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir a Matilha', click: show },
      change,
      { type: 'separator' },
      { label: 'Sair', click: () => app.quit() },
    ]),
  );
}

// ───────────── Chamadas das páginas ─────────────

const fromWeb = (event) => event.senderFrame?.url.startsWith(`${WEB_ORIGIN}/`) ?? false;
const fromSetup = (event) => event.senderFrame?.url.split('#')[0] === pathToFileURL(SETUP).href;

function info() {
  const settings = app.getLoginItemSettings({ path: process.execPath, args: [HIDDEN] });
  return {
    version: app.getVersion(),
    // Desligado no Gerenciador de Tarefas também conta como desligado.
    autostart: { supported: app.isPackaged, enabled: settings.openAtLogin && settings.executableWillLaunchAtLogin },
  };
}

function setAutostart(enabled) {
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: enabled, enabled, path: process.execPath, args: [HIDDEN] });
}

ipcMain.handle('app:info', (event) => {
  if (!fromWeb(event)) throw new Error('página não permitida');
  return info();
});
ipcMain.handle('cloud:open', (event, url) => {
  if (!fromWeb(event)) throw new Error('página não permitida');
  if (typeof url !== 'string' || new URL(url).origin !== CLOUD_ORIGIN) throw new Error('endereço não permitido');
  useCloud(true, url);
});
ipcMain.handle('autostart:set', (event, enabled) => {
  if (!fromWeb(event)) throw new Error('página não permitida');
  setAutostart(enabled === true);
  return info();
});

/**
 * Assistente da primeira vez. `configured` resolve com o login quando conta e empresa estão no banco (os
 * servidores já podem subir), e `finished`, quando a pessoa manda abrir a Matilha.
 */
function runSetup(step, configure) {
  const configured = new Promise((done) => {
    ipcMain.handle('setup:configure', async (event, input) => {
      if (!fromSetup(event)) throw new Error('página não permitida');
      try {
        const email = await configure(input);
        ipcMain.removeHandler('setup:configure');
        done({ email, password: step === 'conta' ? String(input.password) : undefined });
        return null;
      } catch (error) {
        if (error.step) return { step: error.step, message: error.message };
        log.write(`configuração inicial: ${error.stack}\n`);
        return { step: 'empresa', message: 'Não deu para gravar. Tente de novo.' };
      }
    });
  });
  const finished = new Promise((done) => {
    ipcMain.handle('setup:finish', (event, options) => {
      if (!fromSetup(event)) throw new Error('página não permitida');
      ipcMain.removeHandler('setup:finish');
      if (options?.autostart === true) setAutostart(true);
      done();
    });
  });
  open({ file: SETUP, hash: step });
  show();
  return { configured, finished };
}

/** Quem acabou de criar a conta já entra. Se não der, a janela cai na tela de login. */
async function signIn({ email, password }) {
  if (!password) return;
  try {
    const response = await session.defaultSession.fetch(`${API_URL}/auth/login`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!response.ok) log.write(`entrada automática: ${response.status}\n`);
  } catch (error) {
    log.write(`entrada automática: ${error.message}\n`);
  }
}

// ───────────── Vida do app ─────────────

async function boot() {
  mkdirSync(HOME, { recursive: true });
  openLog();
  // A página só pede notificação e copiar texto.
  const allowed = new Set(['notifications', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((contents, permission, done) => done(allowed.has(permission) && [WEB_ORIGIN, CLOUD_ORIGIN].some((origin) => contents.getURL().startsWith(`${origin}/`))));
  createTray();
  if (!process.argv.includes(HIDDEN)) show();

  const env = serverEnv(loadConfig());
  postgres = await fromServer('scripts/local-pg.mjs');
  await postgres.start();
  const database = await fromServer('api/desktop/database.mjs');
  const missing = await database.prepare(env.DATABASE_URL);
  const setup = missing && runSetup(missing, (input) => database.configure(env.DATABASE_URL, input));
  const login = await setup?.configured;

  await Promise.all([
    launch('api', 'api/dist/main.js', API_PORT, env).then(() => waitFor(`${API_URL}/home`)),
    launch('web', 'web/server.js', WEB_PORT, { ...env, PORT: String(WEB_PORT), HOSTNAME: '127.0.0.1' }).then(() => waitFor(`${WEB_ORIGIN}/login`)),
  ]);
  if (login) await signIn(login);
  await setup?.finished;
  if (quitting) return;
  ready = true;
  log.write(`${new Date().toISOString()} no ar: ${WEB_ORIGIN} e ${API_URL}\n`);
  useCloud(existsSync(USE_CLOUD));
  void keepBackups(env).catch((error) => log.write(`backup: ${error.stack}\n`));
}

app.setAppUserModelId('app.matilha.desktop');
if (!app.requestSingleInstanceLock()) app.quit();
else {
  let reopening = false;
  app.on('second-instance', () => {
    if (!quitting) return show();
    // Abriram de novo enquanto fechava: volta assim que o banco terminar de desligar.
    if (!reopening) app.relaunch({ args: process.argv.slice(1).filter((arg) => arg !== HIDDEN) });
    reopening = true;
  });
  app.on('window-all-closed', () => {
    if (!ready) app.quit(); // fechou antes de abrir de vez
  });
  app.on('before-quit', () => (quitting = true));
  let stopped = false;
  app.on('will-quit', (event) => {
    if (stopped) return;
    event.preventDefault();
    tray?.destroy();
    stopAll()
      .catch((error) => log?.write(`ao sair: ${error.stack}\n`))
      .finally(() => {
        stopped = true;
        // Fora deste evento: sem API para esperar, o pedido chegaria com ele ainda aberto e seria ignorado.
        setTimeout(() => app.quit());
      });
  });
  void app.whenReady().then(boot).catch(fail);
}
