import { randomInt, randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { CompanyHeader } from '../backup/company-dump.js';
import { freeSlug } from '../backup/company-import.js';

/** Ninguém entra com esta senha: ela não confere com nada. */
const NO_PASSWORD = '!';
const PLACEHOLDER = '@pessoa.invalid';
/** Sem I, L, O, U, 0 e 1: ninguém confunde ao ditar ou copiar à mão. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Cerca de 59 bits, em grupos de quatro. */
export const newPassword = () => Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')).join('-');

/**
 * Cria a empresa que volta da nuvem, ainda parada. Quem já tem conta aqui com o mesmo e-mail continua com ela; quem não
 * tem ganha uma, sem senha até a volta terminar. Quem só escreveu e não é mais da equipe fica como um nome.
 */
export async function createReturned(db: pg.Client, tenantId: string, { company, people }: CompanyHeader, newId: (id: string) => string, reserved: string[]) {
  const slug = await freeSlug(db, company, reserved);
  await db.query(
    `insert into "Tenant" (id, name, slug, status, "tasksSource", "updatedAt") values ($1, $2, $3, 'SUSPENDED', $4, (now() at time zone 'utc'))`,
    [tenantId, company.name, slug, company.tasksSource],
  );
  const emails = people.map((p) => p.email.trim().toLowerCase());
  const { rows } = await db.query<{ id: string; email: string }>('select id, email from "User" where email = any($1)', [emails]);
  const accounts = new Map(rows.map((u) => [u.email, u.id]));
  const known = new Map<string, string>();
  const created: { id: string; name: string; email: string }[] = [];
  const seen = new Set<string>();
  for (const [i, person] of people.entries()) {
    const email = emails[i];
    const first = !!email && !seen.has(email);
    seen.add(email);
    const account = first && !email.endsWith(PLACEHOLDER) ? accounts.get(email) : undefined;
    if (account) known.set(person.id.toLowerCase(), account);
    else {
      const id = newId(person.id);
      // O e-mail de quem não é da equipe não é ocupado: um dia a pessoa pode ser convidada.
      const own = first && person.role !== null && !email.endsWith(PLACEHOLDER);
      created.push({ id, name: person.name, email: own ? email : `${id}${PLACEHOLDER}` });
    }
  }
  await db.query(
    `insert into "User" (id, name, email, "passwordHash", "updatedAt")
     select p.id, p.name, p.email, '${NO_PASSWORD}', (now() at time zone 'utc') from json_to_recordset($1::json) p(id uuid, name text, email text)`,
    [JSON.stringify(created)],
  );
  const team = people.filter((p) => p.role).map((p) => ({ id: randomUUID(), user: known.get(p.id.toLowerCase()) ?? newId(p.id), role: p.role }));
  await db.query(
    `insert into "Membership" (id, "tenantId", "userId", role)
     select p.id, $2, p.user, p.role from json_to_recordset($1::json) p(id uuid, "user" uuid, role "MemberRole") on conflict do nothing`,
    [JSON.stringify(team), tenantId],
  );
  return { known, created: created.map((p) => p.id) };
}
