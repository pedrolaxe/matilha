export interface SocketData {
  userId: string;
  tenantId: string;
  name: string;
  /** O navegador avisou que a pessoa está parada (sem mexer há alguns minutos). */
  idle?: boolean;
}

/** Status que a pessoa escolhe. "offline" = aparecer offline mesmo conectada. */
export const PRESENCE_STATUSES = ['available', 'away', 'busy', 'offline'] as const;
export type PresenceStatus = (typeof PRESENCE_STATUSES)[number];

export const tenantRoom = (tenantId: string) => `tenant:${tenantId}`;
export const userRoom = (tenantId: string, userId: string) => `user:${tenantId}:${userId}`;
export const channelRoom = (channelId: string) => `channel:${channelId}`;
