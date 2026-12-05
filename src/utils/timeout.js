export class TimeoutError extends Error {
  constructor({ code, message, timeoutMs }) {
    super(message);
    this.name = "TimeoutError";
    this.code = code;
    this.timeoutMs = timeoutMs;
  }
}

export function withTimeout(
  operation,
  {
    timeoutMs,
    code = "REQUEST_TIMEOUT",
    message = "The operation timed out.",
  }
) {
  if (!operation || typeof operation.then !== "function") {
    throw new TypeError("operation must be a promise.");
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError("timeoutMs must be a positive integer.");
  }

  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new TimeoutError({ code, message, timeoutMs }));
    }, timeoutMs);
    timeoutId.unref?.();
  });

  return Promise.race([operation, timeout]).finally(() => {
    clearTimeout(timeoutId);
  });
}
