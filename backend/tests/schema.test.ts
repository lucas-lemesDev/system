import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma';

describe('PostgreSQL schema & GIST constraints (T1.2)', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('has uuid-ossp and btree_gist extensions installed', async () => {
    const extensions = await prisma.$queryRaw<Array<{ extname: string }>>`
      SELECT extname FROM pg_extension
      WHERE extname IN ('uuid-ossp', 'btree_gist')
      ORDER BY extname
    `;
    expect(extensions.map((e) => e.extname)).toEqual(['btree_gist', 'uuid-ossp']);
  });

  it('has exclusion and capacity check constraints created', async () => {
    const constraints = await prisma.$queryRaw<Array<{ conname: string }>>`
      SELECT conname FROM pg_constraint
      WHERE conname IN (
        'no_room_schedule_overlap',
        'no_professional_schedule_overlap',
        'check_sala_capacidade'
      )
      ORDER BY conname
    `;
    expect(constraints.map((c) => c.conname)).toEqual([
      'check_sala_capacidade',
      'no_professional_schedule_overlap',
      'no_room_schedule_overlap',
    ]);
  });
});
