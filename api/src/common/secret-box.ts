import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';

export function seal(key: Buffer, plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
}

export function unseal(key: Buffer, sealed: string): string {
  const [iv, tag, data] = sealed.split('.').map((p) => Buffer.from(p, 'base64url'));
  // Etiqueta inteira: o Node aceitaria uma mais curta, fácil de adivinhar.
  if (!iv || tag?.length !== 16 || !data) throw new Error('Segredo cifrado inválido');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

/**
 * Cifra segredos guardados no banco (chave do OpenRouter, token do Jira) com
 * AES-256-GCM e a APP_ENCRYPTION_KEY. Formato: iv.tag.dados, em base64url.
 */
@Injectable()
export class SecretBox {
  private readonly key: Buffer;

  constructor(config: ConfigService<Env, true>) {
    this.key = Buffer.from(config.get('APP_ENCRYPTION_KEY', { infer: true }), 'hex');
  }

  encrypt(plain: string): string {
    return seal(this.key, plain);
  }

  decrypt(sealed: string): string {
    return unseal(this.key, sealed);
  }
}
