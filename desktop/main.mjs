// App da Matilha para Windows: liga o Postgres embutido, a API e o front, e mostra a janela.
// Fechar a janela pergunta: desliga tudo ou deixa ligado na bandeja, com as rotinas dos agentes rodando.
import { BrowserWindow, Menu, Notification, Tray, app, dialog, ipcMain, nativeImage, net, session, shell, utilityProcess } from 'electron';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { backupBeforeUpdate, backupToday } from './backup.mjs';
import { API_PORT, API_URL, CLOUD_ORIGIN, PG_PORT, WEB_ORIGIN, WEB_PORT } from './ports.mjs';
import { downloadUpdate, findUpdate, isIntact } from './update.mjs';

const SERVER = app.isPackaged ? join(process.resourcesPath, 'server.asar') : join(import.meta.dirname, 'build/server');
const HOME = process.env.MATILHA_APP_HOME || join(homedir(), '.matilha', 'app');
const SETUP = join(import.meta.dirname, 'setup.html');
const ICON = join(import.meta.dirname, 'assets/icon.png');
/** Existe quando a janela deve abrir na nuvem. */
const USE_CLOUD = join(HOME, 'usar-nuvem');
const HIDDEN = '--hidden';
/** O instalador chama o app com isto para ele se fechar direito antes de ser trocado. */
const QUIT = '--quit';
const LAST_VERSION = join(HOME, 'versao');
const UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;
const LOG_BYTES = 5 * 1024 * 1024;
const START_MS = 90_000;
const BACKUP_CHECK_MS = 60 * 60 * 1000;
/** Tempo mínimo da tela de saída, para ela não só piscar. */
const CLOSING_MS = 1200;

const fromServer = (file) => import(pathToFileURL(join(SERVER, file)).href);

let window;
let tray;
let log;
let postgres;
let page = { file: SETUP };
let ready = false;
let quitting = false;
/** Tudo desligado: as janelas já podem fechar. */
let stopped = false;
let asking = false;
/** A pessoa mandou fechar: a tela de saída aparece mesmo com a janela escondida. */
let leaving = false;
/** O banco ligando e as migrações: fechar nessa hora espera acabar. */
let preparing;
/** Versão nova: { version, status: 'available' | 'downloading' | 'ready', percent?, installer? }. */
let update;
let checking;
let downloading;
let askedFor;
let installOnExit;
let hasCloudCompany = async () => false;
/** Alguma empresa daqui está no Pro: o menu da bandeja oferece a nuvem. */
let offersCloud = false;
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
  await preparing?.catch(() => undefined);
  await Promise.all(
    [...children.values()].map(async ({ child, exited }) => {
      child.postMessage('stop');
      await Promise.race([exited, sleep(12_000)]); // a API dá até 10 s aos agentes em andamento
      child.kill();
      await Promise.race([exited, sleep(2000)]); // o banco só desliga depois de a API sair
    }),
  );
  if (postgres) log.write(`${new Date().toISOString()} banco ${(await postgres.stop()) ? 'desligado' : 'não respondeu ao pedido de desligar'}\n`);
}

function fail(error) {
  if (quitting) return;
  log?.write(`${new Date().toISOString()} ERRO ${error.stack ?? error}\n`);
  dialog.showErrorBox('A Matilha não conseguiu continuar', `${error.message}\n\nDetalhes em ${join(HOME, 'matilha.log')}`);
  app.quit();
}

// ───────────── Backup ─────────────

async function backupOptions(env) {
  const { checkFile, defaultBackupDir, exportDatabase, keyIdOf } = await fromServer('api/dist/backup/database-dump.js');
  return {
    // Com outra pasta de dados (testes), os backups ficam nela, e não junto dos de verdade.
    dir: process.env.BACKUP_DIR || (process.env.MATILHA_APP_HOME ? join(HOME, 'db') : defaultBackupDir()),
    write: async (file) => {
      await exportDatabase(env.DATABASE_URL, file, { keyId: keyIdOf(env.APP_ENCRYPTION_KEY) });
      await checkFile(file); // relê tudo: pega arquivo cortado no meio
    },
  };
}

/** Primeira vez desta versão com dados de outra: guarda o banco antes de as migrações mexerem nele. */
async function saveBeforeUpdate(env, database) {
  const last = existsSync(LAST_VERSION) ? readFileSync(LAST_VERSION, 'utf8') : undefined;
  if (last === app.getVersion() || !(await database.hasData(env.DATABASE_URL))) return;
  try {
    const file = await backupBeforeUpdate(await backupOptions(env));
    log.write(`${new Date().toISOString()} atualizada para ${app.getVersion()}; backup: ${file}\n`);
  } catch (error) {
    // Cada migração é tudo ou nada: sem o backup, ainda assim o banco não fica pela metade.
    log.write(`${new Date().toISOString()} backup antes de atualizar falhou: ${error.stack}\n`);
  }
}

/** Um por dia, com o app ligado: confere ao abrir e de hora em hora. Falhar não derruba a Matilha, mas avisa. */
async function keepBackups(env) {
  const { dir, write } = await backupOptions(env);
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

// ───────────── Atualização ─────────────

/** Quem usa a nuvem recebe a versão nova já baixada; os outros, o aviso, e baixam quando quiserem. */
const isPro = async () => existsSync(USE_CLOUD) || (await hasCloudCompany().catch(() => false));
// Pela rede do Electron: respeita o proxy do Windows.
const fromNet = (url, init) => net.fetch(url, init);

/** Uma procura de cada vez. Só no app instalado: no desenvolvimento não há o que trocar. */
function checkUpdate() {
  checking ??= lookForUpdate().finally(() => (checking = undefined));
  return checking;
}

async function lookForUpdate() {
  if (!app.isPackaged || quitting || downloading) return;
  const version = await findUpdate(app.getVersion(), { fetch: fromNet });
  if (!version || downloading) return;
  if (update?.version !== version) setUpdate({ version, status: 'available' });
  if (update.status === 'available' && (await isPro())) await download();
  else announce();
}

/** Baixa e confere; pronta, pergunta se reinicia. Um download de cada vez. */
function download() {
  downloading ??= fetchInstaller(update.version).finally(() => (downloading = undefined));
  return downloading;
}

async function fetchInstaller(version) {
  setUpdate({ version, status: 'downloading', percent: 0 });
  try {
    const installer = await downloadUpdate(version, { fetch: fromNet, dir: join(HOME, 'atualizacao'), onProgress: (percent) => (update.percent = percent) });
    setUpdate({ version, status: 'ready', installer });
  } catch (error) {
    setUpdate({ version, status: 'available' });
    throw error;
  }
  announce();
}

function setUpdate(next) {
  update = next;
  updateTray();
}

async function keepUpdated() {
  while (!quitting) {
    await checkUpdate().catch((error) => log.write(`${new Date().toISOString()} procurar atualização: ${error.message}\n`));
    await sleep(UPDATE_CHECK_MS, undefined, { ref: false });
  }
}

/**
 * A página deste computador mostra o próprio alerta. Com a janela na nuvem, que não fala com o app, a pergunta é dele;
 * sem janela, vai uma notificação. Uma vez para cada etapa da versão.
 */
function announce() {
  const step = `${update.version} ${update.status}`;
  if (askedFor === step || quitting) return;
  const isReady = update.status === 'ready';
  if (window?.isVisible()) {
    if (window.webContents.getURL().startsWith(`${WEB_ORIGIN}/`)) return;
    if (isReady) return void askRestart();
  }
  if (!isReady) askedFor = step;
  const notice = new Notification({
    title: isReady ? `Matilha ${update.version} pronta para instalar` : `Matilha ${update.version} disponível`,
    body: isReady ? 'Abra a Matilha para reiniciar e atualizar.' : 'Abra a Matilha para baixar. Seus dados continuam como estão.',
    icon: ICON,
  });
  notice.on('click', show);
  notice.show();
}

async function askRestart() {
  askedFor = `${update.version} ready`;
  const { response } = await dialog.showMessageBox(window, {
    type: 'info',
    title: 'Matilha',
    message: `A Matilha ${update.version} está pronta`,
    detail: 'Reinicie para aplicar a atualização. Seus dados continuam como estão.',
    buttons: ['Reiniciar agora', 'Depois'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) await installUpdate().catch(updateFailed);
}

/** Baixada: fecha tudo e instala. Senão, baixa. */
async function installUpdate() {
  if (!update || quitting) return;
  if (update.status !== 'ready') return download();
  if (!(await isIntact(update.installer))) {
    setUpdate({ version: update.version, status: 'available' });
    throw new Error('O arquivo da atualização mudou no disco.');
  }
  installOnExit = update.installer.file;
  app.quit();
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
      if (stopped) return;
      event.preventDefault();
      void askQuit();
    });
    window.on('closed', () => (window = undefined));
    // O Pro liga e desliga dentro da janela, e para chegar à bandeja é preciso sair dela.
    window.on('blur', () => void refreshCloudOffer());
    open(page);
  }
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  if (update?.status === 'ready') announce();
}

function openOutside(url) {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
}

function open(target) {
  page = target;
  if (!window) return undefined;
  const loading = target.url ? window.loadURL(target.url) : window.loadFile(target.file, { hash: target.hash });
  return loading.catch((error) => {
    // Navegação trocada no meio também cai aqui. Sem a mensagem: ela traz o endereço, que pode ser um link de convite.
    log?.write(`janela: ${error.code ?? 'erro'} em ${target.url ? new URL(target.url).origin : 'configuração'}\n`);
    if (error.code !== 'ERR_ABORTED' && target === page && target.url?.startsWith(`${CLOUD_ORIGIN}/`)) void cloudFailed(target);
  });
}

// ───────────── Nuvem ─────────────

/** Troca a janela entre a empresa na nuvem e a deste computador, e lembra da escolha. */
function useCloud(on, url = `${CLOUD_ORIGIN}/`) {
  if (on) writeFileSync(USE_CLOUD, '');
  else rmSync(USE_CLOUD, { force: true });
  updateTray();
  if (on) void checkUpdate().catch(() => undefined); // passou a usar a nuvem: a versão nova já pode vir sozinha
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

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 32, height: 32, quality: 'best' }));
  tray.setToolTip('Matilha');
  updateTray();
  tray.on('click', show);
}

const UPDATE_LABEL = {
  available: (version) => `Baixar a versão ${version}`,
  downloading: (version) => `Baixando a versão ${version}…`,
  ready: (version) => `Reiniciar e atualizar para a ${version}`,
};

function updateFailed(error) {
  log.write(`${new Date().toISOString()} atualização: ${error.message}\n`);
  if (!quitting) new Notification({ title: 'Não deu para atualizar', body: 'Confira a internet e tente de novo.', icon: ICON }).show();
}

async function refreshCloudOffer() {
  const next = await hasCloudCompany().catch(() => offersCloud);
  if (next === offersCloud || quitting) return;
  offersCloud = next;
  updateTray();
}

function updateTray() {
  if (!tray || tray.isDestroyed()) return;
  const cloud = existsSync(USE_CLOUD);
  const change = { label: cloud ? 'Usar a Matilha deste computador' : 'Usar a Matilha da nuvem', enabled: ready, click: () => (useCloud(!cloud), show()) };
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir a Matilha', click: show },
      ...(cloud || offersCloud ? [change] : []), // na nuvem, sempre há como voltar
      ...(update ? [{ label: UPDATE_LABEL[update.status](update.version), enabled: update.status !== 'downloading', click: () => void installUpdate().catch(updateFailed) }] : []),
      { type: 'separator' },
      { label: 'Sair', click: () => void askQuit() },
    ]),
  );
}

// ───────────── Fechar ─────────────

/** O X da janela e o Sair da bandeja. */
async function askQuit() {
  if (quitting || asking) return;
  asking = true;
  const visible = window?.isVisible();
  const choices = [
    { label: 'Fechar', run: () => ((leaving = true), app.quit()) },
    ...(ready && visible ? [{ label: 'Deixar em segundo plano', run: () => window.hide() }] : []),
    { label: 'Cancelar', run: () => undefined },
  ];
  const options = {
    type: 'question',
    title: 'Matilha',
    message: 'Fechar a Matilha?',
    detail: ready
      ? `Os agentes e as rotinas param até você abrir de novo, e uma resposta em andamento é interrompida.${visible ? '\n\nEm segundo plano, tudo segue rodando no ícone perto do relógio.' : ''}`
      : 'Ela ainda está abrindo.',
    buttons: choices.map(({ label }) => label),
    defaultId: 0,
    cancelId: choices.length - 1,
    noLink: true,
  };
  const { response } = await (visible ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options)).finally(() => (asking = false));
  if (!quitting) choices[response].run();
}

/** A tela de saída. Sem janela à vista e sem ninguém esperando (o instalador pediu), fecha em silêncio. */
async function showClosing() {
  if (!leaving && !installOnExit && !window?.isVisible()) return;
  const loaded = open({ file: SETUP, hash: installOnExit ? 'atualizando' : 'saindo' });
  show();
  // Desligar o banco trava este processo por instantes: a página precisa estar pronta antes.
  await Promise.race([loaded, sleep(3000)]);
}

/** Todo fechamento passa por aqui: mostra a tela, espera a API e os agentes, desliga o banco e só então sai. */
async function shutdown() {
  tray?.destroy();
  try {
    await Promise.all([showClosing().then(stopAll), leaving && sleep(CLOSING_MS)]);
  } catch (error) {
    log?.write(`ao sair: ${error.stack}\n`);
  }
  stopped = true;
  // Só agora, com o banco desligado: o instalador troca os arquivos e abre a versão nova.
  if (installOnExit) spawn(installOnExit, ['/S', '--updated', '--force-run'], { cwd: HOME, detached: true, stdio: 'ignore' }).on('error', (error) => log?.write(`instalador: ${error.message}\n`)).unref();
  // Fora do before-quit: com ele ainda aberto, o pedido seria ignorado.
  setTimeout(() => app.quit());
}

// ───────────── Chamadas das páginas ─────────────

const fromWeb = (event) => event.senderFrame?.url.startsWith(`${WEB_ORIGIN}/`) ?? false;
const fromSetup = (event) => event.senderFrame?.url.split('#')[0] === pathToFileURL(SETUP).href;

function info() {
  const settings = app.getLoginItemSettings({ path: process.execPath, args: [HIDDEN] });
  return {
    version: app.getVersion(),
    update: update ? { version: update.version, status: update.status, percent: update.percent ?? 0 } : null,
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
ipcMain.handle('update:check', async (event) => {
  if (!fromWeb(event)) throw new Error('página não permitida');
  await checkUpdate();
  return info();
});
ipcMain.handle('update:install', async (event) => {
  if (!fromWeb(event)) throw new Error('página não permitida');
  await installUpdate().catch((error) => {
    log.write(`${new Date().toISOString()} atualização: ${error.message}\n`);
    throw error; // a página avisa
  });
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

/** Liga o banco e aplica as migrações. Devolve também o que falta cadastrar. */
async function prepare(env) {
  postgres = await fromServer('scripts/local-pg.mjs');
  await postgres.start();
  const database = await fromServer('api/desktop/database.mjs');
  await saveBeforeUpdate(env, database);
  const missing = await database.prepare(env.DATABASE_URL);
  writeFileSync(LAST_VERSION, app.getVersion());
  return { database, missing };
}

async function boot() {
  mkdirSync(HOME, { recursive: true });
  openLog();
  // A página só pede notificação e copiar texto.
  const allowed = new Set(['notifications', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((contents, permission, done) => done(allowed.has(permission) && [WEB_ORIGIN, CLOUD_ORIGIN].some((origin) => contents.getURL().startsWith(`${origin}/`))));
  createTray();
  if (!process.argv.includes(HIDDEN)) show();

  const env = serverEnv(loadConfig());
  preparing = prepare(env);
  const { database, missing } = await preparing;
  if (quitting) return;
  rmSync(join(HOME, 'atualizacao', `Matilha-Setup-${app.getVersion()}.exe`), { force: true }); // já instalado
  hasCloudCompany = () => database.hasCloudCompany(env.DATABASE_URL);
  const setup = missing && runSetup(missing, (input) => database.configure(env.DATABASE_URL, input));
  const login = await setup?.configured;
  if (quitting) return;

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
  void refreshCloudOffer();
  void keepBackups(env).catch((error) => log.write(`backup: ${error.stack}\n`));
  void keepUpdated();
}

app.setAppUserModelId('app.matilha.desktop');
if (!app.requestSingleInstanceLock() || process.argv.includes(QUIT)) app.quit();
else {
  let reopening = false;
  app.on('second-instance', (_event, argv) => {
    if (argv.includes(QUIT)) return app.quit();
    if (!quitting) return show();
    // Abriram de novo enquanto fechava: volta assim que o banco terminar de desligar.
    if (!reopening) app.relaunch({ args: process.argv.slice(1).filter((arg) => arg !== HIDDEN) });
    reopening = true;
  });
  app.on('before-quit', (event) => {
    if (stopped) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    void shutdown();
  });
  void app.whenReady().then(boot).catch(fail);
}
