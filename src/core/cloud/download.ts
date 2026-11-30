import { UserError } from '../../cli/errors';
import { toNetworkError, USER_AGENT } from '../lookup/http';

export interface DownloadOptions {
  readonly signal: AbortSignal;
  /** 응답이 시작되기 전이나 받는 도중에 이 시간 동안 아무것도 오지 않으면 포기합니다. */
  readonly timeoutMs: number;
  readonly fetch?: typeof fetch;
  /** 바뀌었을 때만 받는 조건부 요청 헤더(If-None-Match, If-Modified-Since) 등입니다. */
  readonly headers?: Readonly<Record<string, string>>;
  /** 이보다 크면 받다가 그만둡니다. 기본값은 64 MB입니다. */
  readonly maxBytes?: number;
}

export interface Download {
  readonly status: number;
  /** 304(바뀌지 않음)나 실패 응답이면 빈 문자열입니다. */
  readonly text: string;
  readonly etag?: string;
  readonly lastModified?: string;
}

/** 목록 하나는 커도 몇 MB입니다. 끝없이 보내는 서버에 메모리를 다 쓰지 않도록 상한을 둡니다. */
const MAX_BYTES = 64 * 1024 * 1024;

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toString()} MB`
    : `${bytes.toString()} bytes`;
}

/**
 * 큰 텍스트 파일을 받습니다. 전체 시간이 아니라 데이터가 끊긴 시간으로 시간 초과를 판단해서,
 * 느린 연결에서도 받는 중이면 계속 기다리고 멈춘 서버는 timeoutMs 뒤에 포기합니다.
 */
export async function downloadText(url: string, options: DownloadOptions): Promise<Download> {
  const host = new URL(url).host;
  const idle = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const restartTimer = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      idle.abort(new DOMException(`${host} stopped answering`, 'TimeoutError'));
    }, options.timeoutMs);
  };

  restartTimer();
  try {
    const response = await (options.fetch ?? fetch)(url, {
      headers: { 'user-agent': USER_AGENT, ...options.headers },
      signal: AbortSignal.any([options.signal, idle.signal]),
    });
    const etag = response.headers.get('etag') ?? undefined;
    const lastModified = response.headers.get('last-modified') ?? undefined;
    const validators = {
      ...(etag === undefined ? {} : { etag }),
      ...(lastModified === undefined ? {} : { lastModified }),
    };
    if (!response.ok) {
      await response.body?.cancel();
      return { status: response.status, text: '', ...validators };
    }

    const chunks: Uint8Array[] = [];
    let size = 0;
    const limit = options.maxBytes ?? MAX_BYTES;
    // Node의 fetch 타입은 본문 조각을 any로 알려 주지만 실제로는 바이트 배열입니다.
    const reader = response.body?.getReader() as
      ReadableStreamDefaultReader<Uint8Array> | undefined;
    for (;;) {
      restartTimer();
      const chunk = reader === undefined ? undefined : await reader.read();
      if (chunk === undefined || chunk.done) {
        break;
      }
      size += chunk.value.byteLength;
      if (size > limit) {
        await reader?.cancel();
        throw new UserError(`${host} sent more than ${formatSize(limit)}`);
      }
      chunks.push(chunk.value);
    }
    return { status: response.status, text: Buffer.concat(chunks).toString('utf8'), ...validators };
  } catch (error) {
    if (error instanceof UserError) {
      throw error;
    }
    throw toNetworkError(error, host, options);
  } finally {
    clearTimeout(timer);
  }
}
