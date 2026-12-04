// SPDX-License-Identifier: MIT
export const MAX_DECK_CODE_BYTES = 12_000;

export class DeckCodeWriter {
  bytes: number[] = [];

  uint(value: number) {
    if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff)
      throw new Error("Deck code contains an invalid number.");
    do {
      const byte = value % 128;
      value = Math.floor(value / 128);
      this.bytes.push(byte + (value ? 128 : 0));
    } while (value);
  }

  text(value: string, limit: number) {
    const bytes = new TextEncoder().encode(value);
    if (bytes.length > limit) throw new Error("Deck code text is too long.");
    this.uint(bytes.length);
    this.bytes.push(...bytes);
  }
}

export class DeckCodeReader {
  offset = 0;
  bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  byte(): number {
    if (this.offset >= this.bytes.length) throw new Error("This deck code is incomplete.");
    return this.bytes[this.offset++];
  }

  uint(max = 0xffffffff): number {
    let value = 0;
    for (let index = 0; index < 5; index++) {
      const byte = this.byte();
      value += (byte & 127) * 128 ** index;
      if (value > max) throw new Error("This deck code exceeds the supported limits.");
      if (byte < 128) {
        if (index && byte === 0) throw new Error("This deck code has an invalid number.");
        return value;
      }
    }
    throw new Error("This deck code has an invalid number.");
  }

  text(limit: number): string {
    return this.utf8(this.uint(limit));
  }

  utf8(size: number): string {
    if (size > this.bytes.length - this.offset) throw new Error("This deck code is incomplete.");
    const value = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      this.bytes.subarray(this.offset, this.offset + size),
    );
    this.offset += size;
    return value;
  }
}

function checksum(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return crc;
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function encodeDeckCodeBytes(bytes: number[]): string {
  if (![1, 2, 3, 4].includes(bytes[0])) throw new Error("This deck code version is not supported.");
  if (bytes.length + 2 > MAX_DECK_CODE_BYTES)
    throw new Error("This deck is too large to share in a link.");
  const crc = checksum(Uint8Array.from(bytes));
  return `mbx${bytes[0]}.${base64url(Uint8Array.from([...bytes, crc >> 8, crc & 255]))}`;
}

export function decodeDeckCodeBytes(code: string): Uint8Array {
  if (!/^mbx[1234]\./.test(code)) throw new Error("This deck code version is not supported.");
  const encoded = code.slice(5);
  if (encoded.length > (MAX_DECK_CODE_BYTES * 4) / 3 || !/^[A-Za-z0-9_-]+$/.test(encoded))
    throw new Error("This deck code is invalid or too large.");
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(encoded.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
      c.charCodeAt(0),
    );
  } catch {
    throw new Error("This deck code is incomplete or invalid.");
  }
  if (bytes.length < 4 || base64url(bytes) !== encoded)
    throw new Error("This deck code is incomplete or invalid.");
  const body = bytes.subarray(0, -2);
  if (checksum(body) !== bytes[bytes.length - 2] * 256 + bytes[bytes.length - 1])
    throw new Error("This deck code is incomplete or damaged. Ask for a new link.");
  if (body[0] !== Number(code[3])) throw new Error("This deck code has mismatched versions.");
  return body;
}
