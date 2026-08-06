/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * Minecraft console input/output encoding helpers.
 */

import iconv from 'iconv-lite';

export const CONSOLE_ENCODINGS = [
  'utf8', 'utf16', 'gbk', 'gb2312', 'gb18030', 'big5', 'big5hkscs', 'shift_jis',
] as const;

export type ConsoleEncoding = typeof CONSOLE_ENCODINGS[number];

export type ConsoleEncodingSettings = {
  inputEncoding: ConsoleEncoding;
  outputEncoding: ConsoleEncoding;
};

const DEFAULT_ENCODING: ConsoleEncoding = 'utf8';

const ICONV_NAMES: Record<ConsoleEncoding, string> = {
  utf8: 'utf8',
  // Pipe input/output cannot safely receive a new BOM for every command. The UI label remains UTF-16,
  // while the transport uses explicit little-endian UTF-16 without repeated BOM bytes.
  utf16: 'utf16le',
  gbk: 'gbk',
  gb2312: 'gb2312',
  gb18030: 'gb18030',
  big5: 'big5',
  big5hkscs: 'big5hkscs',
  shift_jis: 'shift_jis',
};


export function normalizeConsoleEncoding(value: unknown): ConsoleEncoding {
  return typeof value === 'string' && (CONSOLE_ENCODINGS as readonly string[]).includes(value)
    ? value as ConsoleEncoding
    : DEFAULT_ENCODING;
}

export function consoleEncodingLabel(value: ConsoleEncoding): string {
  return ({
    utf8: 'UTF-8', utf16: 'UTF-16', gbk: 'GBK', gb2312: 'GB2312', gb18030: 'GB18030',
    big5: 'BIG5', big5hkscs: 'BIG5-HKSCS', shift_jis: 'Shift_JIS',
  } satisfies Record<ConsoleEncoding, string>)[value];
}

export function createConsoleDecoder(value: ConsoleEncoding) {
  return iconv.getDecoder(ICONV_NAMES[value] as any);
}

/** Encode one console command. Reject lossy conversions instead of silently replacing text with question marks. */
export function encodeConsoleInput(content: string, value: ConsoleEncoding): Buffer {
  const codec = ICONV_NAMES[value] as any;
  const encoded = iconv.encode(content, codec, { addBOM: false });
  const roundTrip = iconv.decode(encoded, codec, { stripBOM: true });
  if (roundTrip !== content) {
    throw new Error(`指令包含 ${consoleEncodingLabel(value)} 無法表示的字元，請改用 UTF-8 或其他相容輸入編碼`);
  }
  return encoded;
}

/**
 * Preserve BlockPilotMC's existing UTF-8 JVM behavior without forcing unsupported legacy values.
 * Java 18+ only specifies UTF-8/COMPAT for file.encoding, and non-UTF stdout/stderr properties are
 * implementation-specific. Legacy selections therefore transcode the process pipe only; the server
 * launcher must actually emit/read the same bytes.
 */
export function javaConsoleEncodingOptions(settings: ConsoleEncodingSettings): string[] {
  if (settings.inputEncoding !== 'utf8' || settings.outputEncoding !== 'utf8') return [];
  return [
    '-Dfile.encoding=UTF-8',
    '-Dsun.stdout.encoding=UTF-8',
    '-Dsun.stderr.encoding=UTF-8',
  ];
}
