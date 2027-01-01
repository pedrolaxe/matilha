// Onde ficam os backups e como se chamam: peças comuns do backup.mjs e do restore.mjs.
import { defaultBackupDir } from '../api/src/backup/database-dump.ts';
import { env } from './local-pg.mjs';

export const DB = 'agent_central';
export const BACKUP_NAME = /^agent_central-\d{8}-\d{6}\.ndjson\.gz$/;
export const BACKUP_DIR = env('BACKUP_DIR') || defaultBackupDir();

export function stamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}
