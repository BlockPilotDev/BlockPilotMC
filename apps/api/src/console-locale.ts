/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * Console-only localization selected by the Windows/Linux launcher.
 */

export type ConsoleLocale = 'en' | 'zh-TW' | 'zh-CN';

function normalizeConsoleLocale(value: string | undefined): ConsoleLocale {
  const normalized = value?.trim().toLowerCase();
  if (normalized === 'zh-tw' || normalized === 'tw' || normalized === 'traditional') return 'zh-TW';
  if (normalized === 'zh-cn' || normalized === 'zh' || normalized === 'cn' || normalized === 'simplified') return 'zh-CN';
  return 'en';
}

export const consoleLocale: ConsoleLocale = normalizeConsoleLocale(process.env.BLOCKPILOT_LOCALE);

export function consoleText(values: { en: string; zhTW: string; zhCN: string }): string {
  if (consoleLocale === 'zh-TW') return values.zhTW;
  if (consoleLocale === 'zh-CN') return values.zhCN;
  return values.en;
}

export function translateSecurityWarning(message: string): string {
  const translations: Record<string, { en: string; zhTW: string; zhCN: string }> = {
    'Windows DPAPI 無法使用，JWT 金鑰目前由本機受限檔案保存。': {
      en: 'Windows DPAPI is unavailable. The JWT key is currently stored in a locally protected file.',
      zhTW: 'Windows DPAPI 無法使用，JWT 金鑰目前由本機受限檔案保存。',
      zhCN: 'Windows DPAPI 无法使用，JWT 密钥目前由本机受限文件保存。',
    },
    'Windows DPAPI 無法使用，JWT 金鑰已改由本機受限檔案保存。': {
      en: 'Windows DPAPI is unavailable. The JWT key has been moved to a locally protected file.',
      zhTW: 'Windows DPAPI 無法使用，JWT 金鑰已改由本機受限檔案保存。',
      zhCN: 'Windows DPAPI 无法使用，JWT 密钥已改由本机受限文件保存。',
    },
  };
  const translated = translations[message];
  return translated ? consoleText(translated) : message;
}
