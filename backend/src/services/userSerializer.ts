import { Prisma } from '@prisma/client';
import { AppError } from '../errors/AppError';

export const userSelect = {
  id: true,
  nome: true,
  email: true,
  cpf: true,
  telefone: true,
  especialidade: true,
  role: true,
  ativo: true,
  criado_em: true,
  atualizado_em: true,
  servicos_vinculados: {
    select: {
      servico: {
        select: {
          id: true,
          nome: true,
          duracao_minutos: true,
          preco_padrao: true,
          ativo: true,
        },
      },
    },
  },
} satisfies Prisma.UsuarioSelect;

export type SelectedUser = Prisma.UsuarioGetPayload<{ select: typeof userSelect }>;

export function serializeUser(user: SelectedUser) {
  const { servicos_vinculados, ...rest } = user;
  const servicos = servicos_vinculados.map((link) => ({
    id: link.servico.id,
    nome: link.servico.nome,
    duracao_minutos: link.servico.duracao_minutos,
    preco_padrao: Number(link.servico.preco_padrao),
    ativo: link.servico.ativo,
  }));

  return {
    ...rest,
    servico_ids: servicos.map((s) => s.id),
    servicos,
  };
}

export async function validateServiceIds(tx: Prisma.TransactionClient, servicoIds: string[]) {
  const uniqueIds = [...new Set(servicoIds)];
  if (uniqueIds.length === 0) return uniqueIds;

  const found = await tx.servico.findMany({
    where: { id: { in: uniqueIds } },
    select: { id: true },
  });

  if (found.length !== uniqueIds.length) {
    throw new AppError(400, 'Um ou mais serviços informados não existem');
  }

  return uniqueIds;
}
