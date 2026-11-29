// RIPEstat과 CAIDA 응답을 읽을 때 쓰는 도우미입니다. 응답 형식이 바뀌어도 죽지 않고 값을 건너뜁니다.

export type JsonObject = Readonly<Record<string, unknown>>;

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 앞뒤 공백을 뺀 문자열입니다. 비어 있으면 undefined입니다. */
export function readText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 0 이상의 정수입니다. "42"처럼 문자열로 온 숫자도 받습니다. */
export function readCount(value: unknown): number | undefined {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isSafeInteger(number) && number >= 0
    ? number
    : undefined;
}

/** 15169, "15169", "AS15169" 형식의 AS 번호입니다. */
export function readAsn(value: unknown): number | undefined {
  const text = typeof value === 'number' ? String(value) : readText(value);
  const match = text === undefined ? null : /^(?:as)?(\d+)$/i.exec(text);
  return match === null ? undefined : readCount(match[1]);
}
