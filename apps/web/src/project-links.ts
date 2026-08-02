/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：集中保存 BlockPilot 官方 GitHub 與 Discord 連結。
 * 維護原則：這些連結屬於產品發行設定，不提供面板管理員在 UI 中變更。
 */

export type ProjectLinks = { github: string; discord: string };

export const PROJECT_LINKS: Readonly<ProjectLinks> = Object.freeze({
  /** BlockPilot 官方 GitHub Repository 或組織頁面。 */
  github: 'https://github.com/BlockPilotDev/BlockPilotMC',

  /** BlockPilot 官方 Discord 邀請網址；尚未建立時保持空字串。 */
  discord: '',
});
