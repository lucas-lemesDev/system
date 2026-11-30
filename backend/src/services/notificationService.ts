import { EventEmitter } from 'node:events';
import { NotificationType, Notificacao, Prisma, UserRole } from '@prisma/client';

class NotificationBus extends EventEmitter {}

export const notificationBus = new NotificationBus();
notificationBus.setMaxListeners(100);

export interface SerializedNotification {
  id: string;
  destinatario_id: string;
  agendamento_id: string | null;
  tipo: NotificationType;
  mensagem: string;
  lida: boolean;
  criado_em: string;
}

export function serializeNotification(notif: Notificacao): SerializedNotification {
  return {
    id: notif.id,
    destinatario_id: notif.destinatario_id,
    agendamento_id: notif.agendamento_id,
    tipo: notif.tipo,
    mensagem: notif.mensagem,
    lida: notif.lida,
    criado_em: notif.criado_em.toISOString(),
  };
}

/**
 * Cria notificações In-App dentro da transação para todos os usuários ADM ativos (RN08).
 */
export async function createAdminNotifications(
  tx: Prisma.TransactionClient,
  params: {
    agendamentoId: string | null;
    tipo: NotificationType;
    mensagem: string;
  },
): Promise<Notificacao[]> {
  const admins = await tx.usuario.findMany({
    where: {
      role: UserRole.ADM,
      ativo: true,
    },
    select: { id: true },
  });

  if (admins.length === 0) {
    return [];
  }

  const created = await tx.notificacao.createManyAndReturn({
    data: admins.map((adm) => ({
      destinatario_id: adm.id,
      agendamento_id: params.agendamentoId,
      tipo: params.tipo,
      mensagem: params.mensagem,
    })),
  });

  return created;
}

/**
 * Publica notificações no barramento em memória somente após o commit da transação.
 */
export function publishAdminNotifications(notifications: Notificacao[]): void {
  for (const notif of notifications) {
    notificationBus.emit(`adm:${notif.destinatario_id}`, serializeNotification(notif));
  }
}
