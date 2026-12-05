import fetch from "node-fetch";
import { AppStoreServerAPIClient } from "@apple/app-store-server-library";

const DEFAULT_REQUEST_TIMEOUT_MS = 8_000;

export class AbortableAppStoreServerAPIClient extends AppStoreServerAPIClient {
  constructor(
    signingKey,
    keyId,
    issuerId,
    bundleId,
    environment,
    { requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS } = {}
  ) {
    super(signingKey, keyId, issuerId, bundleId, environment);

    if (!Number.isSafeInteger(requestTimeoutMs) || requestTimeoutMs <= 0) {
      throw new TypeError("requestTimeoutMs must be a positive integer.");
    }
    this.requestTimeoutMs = requestTimeoutMs;
  }

  async makeFetchRequest(path, query, method, body, headers) {
    const controller = new AbortController();
    let timeoutId;

    const clearRequestTimeout = () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    timeoutId = setTimeout(() => {
      controller.abort();
    }, this.requestTimeoutMs);
    timeoutId.unref?.();

    let response;
    try {
      response = await fetch(
        `${this.urlBase}${path}?${query.toString()}`,
        {
          method,
          body,
          headers,
          signal: controller.signal,
        }
      );
    } catch (error) {
      clearRequestTimeout();
      if (controller.signal.aborted) {
        const timeoutError = new Error(
          "The App Store Server API request timed out."
        );
        timeoutError.name = "AppleHttpTimeoutError";
        timeoutError.code = "APPLE_HTTP_TIMEOUT";
        timeoutError.cause = error;
        throw timeoutError;
      }
      throw error;
    }

    // node-fetch resolves after headers arrive. Keep the signal active while
    // parsing the body, since a stalled body previously occupied a route slot.
    response.body?.once("end", clearRequestTimeout);
    response.body?.once("close", clearRequestTimeout);
    response.body?.once("error", clearRequestTimeout);

    const originalJson = response.json.bind(response);
    response.json = async (...args) => {
      try {
        return await originalJson(...args);
      } finally {
        clearRequestTimeout();
      }
    };

    if (!response.body) clearRequestTimeout();
    return response;
  }
}
