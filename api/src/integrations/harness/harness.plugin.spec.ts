import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.js';
import { HarnessPlugin } from './harness.plugin.js';

function plugin(dir: string | undefined, tenants = 'reserva') {
  const env: Record<string, string | undefined> = { HARNESS_PLANS_DIR: dir, HARNESS_TENANTS: tenants };
  return new HarnessPlugin({ get: (k: string) => env[k] } as unknown as ConfigService<Env, true>);
}

describe('HarnessPlugin', () => {
  let dir: string;
  let harness: HarnessPlugin;
  const tool = (name: string) => harness.tools.find((t) => t.name === name)!;
  const plan = { key: 'now-861', title: 'Filtro: sprint atual', groups: ['backoffice-fly', 'now-frontend'], body: '- [ ] API\n- [x] Tela' };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'harness-spec-'));
    harness = plugin(dir);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('sem HARNESS_PLANS_DIR não tem pasta (o módulo não registra o plugin)', () => {
    expect(plugin(undefined).dir).toBeNull();
  });

  it('só as empresas de HARNESS_TENANTS enxergam o plugin (a pasta é de uma pessoa)', () => {
    expect(plugin(dir, ' reserva , outra ').availableFor('reserva')).toBe(true);
    expect(plugin(dir, 'reserva').availableFor('studio-1001')).toBe(false);
    expect(plugin(dir, '').availableFor('reserva')).toBe(false);
  });

  it('grava no formato do harness, com a chave em maiúsculas e o título entre aspas quando precisa', async () => {
    const result = await tool('harness_save_plan').run({}, plan);
    expect(result).toMatchObject({ key: 'NOW-861', file: 'plans/NOW-861.md', created: true, done: 1, total: 2 });
    const text = await readFile(join(dir, 'NOW-861.md'), 'utf8');
    expect(text).toMatch(
      /^---\ntitle: "Filtro: sprint atual"\ncreated: \d{4}-\d{2}-\d{2}\ntasks: \[NOW-861\]\ngroups: \[backoffice-fly, now-frontend\]\nstatus: ativo\n---\n\n- \[ \] API\n- \[x\] Tela\n$/,
    );
  });

  it('ao substituir, mantém o created antigo e descarta frontmatter mandado pelo modelo', async () => {
    await writeFile(join(dir, 'NOW-861.md'), '---\ntitle: Velho\ncreated: 2026-01-02\ntasks: [NOW-861]\ngroups: []\nstatus: ativo\n---\n\n- [ ] a\n');
    const result = await tool('harness_save_plan').run({}, { ...plan, status: 'concluído', body: '---\ntitle: x\n---\n- [x] a' });
    expect(result).toMatchObject({ created: false, done: 1, total: 1 });
    const text = await readFile(join(dir, 'NOW-861.md'), 'utf8');
    expect(text).toContain('created: 2026-01-02');
    expect(text).toContain('status: concluído');
    expect(text.match(/^---$/gm)).toHaveLength(2);
  });

  it('recusa caminho, chave fora dos projetos liberados e grupo inválido', async () => {
    const save = tool('harness_save_plan');
    await expect(save.run({}, { ...plan, key: '../../etc/passwd' })).rejects.toThrow('não é uma chave');
    await expect(save.run({}, { ...plan, key: 'NOW-1/../../x' })).rejects.toThrow('não é uma chave');
    await expect(save.run({ projectKeys: 'NOW' }, { ...plan, key: 'CRM-5' })).rejects.toThrow('não está liberado');
    expect(() => save.preview!({}, { ...plan, groups: ['../x'] })).toThrow('não é um id de grupo');
    expect(() => save.preview!({}, { ...plan, body: '' })).toThrow('corpo');
    // A prévia (antes da aprovação) também barra o projeto não liberado.
    expect(() => save.preview!({ projectKeys: 'NOW' }, { ...plan, key: 'CRM-5' })).toThrow('não está liberado');
  });

  it('lê e lista com progresso, respeitando os projetos liberados', async () => {
    await tool('harness_save_plan').run({}, plan);
    await tool('harness_save_plan').run({}, { ...plan, key: 'CRM-2', title: 'Outro' });
    await writeFile(join(dir, 'CENTRAL-STV.md'), '---\ntitle: fora do padrão\n---\n');

    const read = (await tool('harness_read_plan').run({}, { key: 'NOW-861' })) as Record<string, unknown>;
    expect(read).toMatchObject({ exists: true, title: 'Filtro: sprint atual', status: 'ativo', groups: ['backoffice-fly', 'now-frontend'], done: 1, total: 2 });
    expect(await tool('harness_read_plan').run({}, { key: 'NOW-9' })).toEqual({ exists: false, key: 'NOW-9' });

    const all = (await tool('harness_list_plans').run({}, {})) as { plans: { key: string }[] };
    expect(all.plans.map((p) => p.key).sort()).toEqual(['CRM-2', 'NOW-861']);
    const onlyNow = (await tool('harness_list_plans').run({ projectKeys: 'NOW' }, {})) as { plans: { key: string }[] };
    expect(onlyNow.plans.map((p) => p.key)).toEqual(['NOW-861']);
  });
});
