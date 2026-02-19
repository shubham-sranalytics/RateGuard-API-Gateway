import express, { Request, Response } from "express";
import http from "http";
import { createRateLimiter, RateLimiterMiddleware } from "../src/middleware/rateLimiter";

function makeRequest(server: http.Server, path: string, method: string = "GET"): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
    return new Promise((resolve, reject) => {
        const address = server.address();
        if (!address || typeof address === "string") {
            return reject(new Error("Server not listening"));
        }
        const options = { hostname: "127.0.0.1", port: address.port, path, method };
        const req = http.request(options, (res) => {
            let body = "";
            res.on("data", (chunk) => { body += chunk; });
            res.on("end", () => {
                resolve({ status: res.statusCode || 0, headers: res.headers, body });
            });
        });
        req.on("error", reject);
        req.end();
    });
}

describe("rateLimiter middleware", () => {
    let app: express.Express;
    let server: http.Server;
    let limiter: RateLimiterMiddleware;

    afterEach(async () => {
        if (limiter) {
            await limiter.close();
        }
        if (server) {
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }
    });

    test("allows requests within token bucket limit", async () => {
        app = express();
        limiter = createRateLimiter({ algorithm: "token-bucket", capacity: 5, refillRate: 1, store: "memory" });
        app.use(limiter);
        app.get("/test", (_req: Request, res: Response) => { res.json({ ok: true }); });
        server = app.listen(0);

        const result = await makeRequest(server, "/test");
        expect(result.status).toBe(200);
        expect(result.headers["x-ratelimit-limit"]).toBe("5");
        expect(result.headers["x-ratelimit-remaining"]).toBe("4");
    });

    test("returns 429 when token bucket exhausted", async () => {
        app = express();
        limiter = createRateLimiter({ algorithm: "token-bucket", capacity: 2, refillRate: 1, store: "memory" });
        app.use(limiter);
        app.get("/test", (_req: Request, res: Response) => { res.json({ ok: true }); });
        server = app.listen(0);

        await makeRequest(server, "/test");
        await makeRequest(server, "/test");
        const result = await makeRequest(server, "/test");
        expect(result.status).toBe(429);
        expect(result.headers["retry-after"]).toBeDefined();
        expect(result.headers["x-ratelimit-remaining"]).toBe("0");
    });

    test("allows requests within sliding window limit", async () => {
        app = express();
        limiter = createRateLimiter({ algorithm: "sliding-window", windowSize: 60, maxRequests: 5, store: "memory" });
        app.use(limiter);
        app.get("/test", (_req: Request, res: Response) => { res.json({ ok: true }); });
        server = app.listen(0);

        const result = await makeRequest(server, "/test");
        expect(result.status).toBe(200);
        expect(result.headers["x-ratelimit-limit"]).toBe("5");
    });

    test("returns 429 when sliding window limit reached", async () => {
        app = express();
        limiter = createRateLimiter({ algorithm: "sliding-window", windowSize: 60, maxRequests: 2, store: "memory" });
        app.use(limiter);
        app.get("/test", (_req: Request, res: Response) => { res.json({ ok: true }); });
        server = app.listen(0);

        await makeRequest(server, "/test");
        await makeRequest(server, "/test");
        const result = await makeRequest(server, "/test");
        expect(result.status).toBe(429);
    });

    test("uses custom keyGenerator", async () => {
        app = express();
        limiter = createRateLimiter({
            algorithm: "token-bucket", capacity: 1, refillRate: 1, store: "memory",
            keyGenerator: (req: Request) => req.headers["x-api-key"] as string || "anonymous",
        });
        app.use(limiter);
        app.get("/test", (_req: Request, res: Response) => { res.json({ ok: true }); });
        server = app.listen(0);

        const address = server.address();
        if (!address || typeof address === "string") throw new Error("no address");

        const makeKeyedRequest = (apiKey: string): Promise<{ status: number }> => {
            return new Promise((resolve, reject) => {
                const req = http.request({
                    hostname: "127.0.0.1", port: (address as any).port,
                    path: "/test", method: "GET",
                    headers: { "x-api-key": apiKey },
                }, (res) => {
                    res.on("data", () => {});
                    res.on("end", () => resolve({ status: res.statusCode || 0 }));
                });
                req.on("error", reject);
                req.end();
            });
        };

        await makeKeyedRequest("key-a");
        const resultA = await makeKeyedRequest("key-a");
        const resultB = await makeKeyedRequest("key-b");
        expect(resultA.status).toBe(429);
        expect(resultB.status).toBe(200);
    });

    test("includes x-ratelimit-reset header", async () => {
        app = express();
        limiter = createRateLimiter({ algorithm: "token-bucket", capacity: 5, refillRate: 1, store: "memory" });
        app.use(limiter);
        app.get("/test", (_req: Request, res: Response) => { res.json({ ok: true }); });
        server = app.listen(0);

        const result = await makeRequest(server, "/test");
        expect(result.headers["x-ratelimit-reset"]).toBeDefined();
        const resetTime = parseInt(result.headers["x-ratelimit-reset"] as string);
        expect(resetTime).toBeGreaterThan(Math.floor(Date.now() / 1000));
    });
});
