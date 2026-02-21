/**
 * Mock OTLP HTTP server for integration testing.
 * Accepts POST requests to /v1/metrics and /v1/logs,
 * records request metadata and bodies.
 */

export interface RecordedRequest {
  path: string;
  contentType: string;
  bodyLength: number;
  timestamp: number;
}

export interface MockOtlpServer {
  url: string;
  port: number;
  /** All recorded requests */
  requests: RecordedRequest[];
  /** Requests to /v1/metrics */
  metricRequests: RecordedRequest[];
  /** Requests to /v1/logs */
  logRequests: RecordedRequest[];
  /** Reset recorded data */
  reset(): void;
  /** Stop the server */
  stop(): void;
  /** Wait until at least n requests have been received */
  waitForRequests(n: number, timeoutMs?: number): Promise<void>;
  /** Wait until at least n metric requests have been received */
  waitForMetricRequests(n: number, timeoutMs?: number): Promise<void>;
  /** Wait until at least n log requests have been received */
  waitForLogRequests(n: number, timeoutMs?: number): Promise<void>;
}

export async function createMockOtlpServer(): Promise<MockOtlpServer> {
  const requests: RecordedRequest[] = [];
  const metricRequests: RecordedRequest[] = [];
  const logRequests: RecordedRequest[] = [];

  const server = Bun.serve({
    port: 0, // random available port
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname;

      if (req.method === "POST") {
        const body = await req.arrayBuffer();
        const record: RecordedRequest = {
          path,
          contentType: req.headers.get("content-type") ?? "unknown",
          bodyLength: body.byteLength,
          timestamp: Date.now(),
        };

        requests.push(record);

        if (path === "/v1/metrics") {
          metricRequests.push(record);
        } else if (path === "/v1/logs") {
          logRequests.push(record);
        }

        // Return 200 OK with empty OTLP response
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      return new Response("Not Found", { status: 404 });
    },
  });

  const port = server.port;

  function waitForCollection(
    collection: RecordedRequest[],
    n: number,
    timeoutMs: number = 15000,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      if (collection.length >= n) {
        resolve();
        return;
      }

      const deadline = Date.now() + timeoutMs;
      const interval = setInterval(() => {
        if (collection.length >= n) {
          clearInterval(interval);
          resolve();
        } else if (Date.now() > deadline) {
          clearInterval(interval);
          reject(
            new Error(
              `Timeout waiting for ${n} requests (got ${collection.length})`,
            ),
          );
        }
      }, 50);
    });
  }

  return {
    url: `http://localhost:${port}`,
    port,
    requests,
    metricRequests,
    logRequests,
    reset() {
      requests.length = 0;
      metricRequests.length = 0;
      logRequests.length = 0;
    },
    stop() {
      server.stop(true);
    },
    waitForRequests: (n, timeout) => waitForCollection(requests, n, timeout),
    waitForMetricRequests: (n, timeout) =>
      waitForCollection(metricRequests, n, timeout),
    waitForLogRequests: (n, timeout) =>
      waitForCollection(logRequests, n, timeout),
  };
}
