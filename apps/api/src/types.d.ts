/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import '@fastify/jwt';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string; username: string; role: string; jti: string };
    user: { sub: string; username: string; role: string; jti: string };
  }
}
