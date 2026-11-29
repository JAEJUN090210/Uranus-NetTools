/** 동시에 실행하는 작업을 max개로 제한하는 함수를 만듭니다. 자리가 나면 기다린 순서대로 실행합니다. */
export function createLimiter(max: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: (() => void)[] = [];

  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active < max) {
      active++;
    } else {
      // 끝난 작업이 자리를 그대로 넘겨주므로 active는 바뀌지 않습니다.
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
      });
    }
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next === undefined) {
        active--;
      } else {
        next();
      }
    }
  };
}
