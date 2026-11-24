export interface SocketData {
  userId: string;
  tenantId: string;
  name: string;
}

export const tenantRoom = (tenantId: string) => `tenant:${tenantId}`;
export const userRoom = (tenantId: string, userId: string) => `user:${tenantId}:${userId}`;
export const channelRoom = (channelId: string) => `channel:${channelId}`;
