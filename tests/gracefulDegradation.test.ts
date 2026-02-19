import express, { Request, Response } from "express";
import http from "http";
import Redis from "ioredis";
import { createRateLimiter, RateLimiterMiddleware } from "../src/middleware/rateLimiter";

function makeRequest(
    server: http.Server,
    path: string,
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
    return new Promise((resolve, reject) => {
        const address = server.address();
        if (!address || typeof address === "string") {
            return reject(new Error("Server not listening"));
        }
        const options = { hostname: "127.0.0.1", port: address.port, path, method: "GET" };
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

describe("Graceful Degradation", () => {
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

    test("works normally with Redis connected", async () => {
        const app = express();
        limiter = createRateLimiter({
            algorithm: "token-bucket",
            capacity: 5,
            refillRate: 1,
            store: "redis",
            redisUrl: "redis://localhost:6379",
            keyPrefix: "gd:test1:",
        });
        app.use(limiter);
        app.get("/test", (_req: Request, res: Response) => { res.json({ ok: true }); });
        server = app.listen(0);

        await new Promise((resolve) => setTimeout(resolve, 200));

        const result = await makeRequest(server, "/test");
        expect(result.status).toBe(200);
        expect(result.headers["x-ratelimit-limit"]).toBe("5");
    });

    test("enforces rate limit with Redis", async () => {
        const uniquePrefix = "gd:enforce:" + Date.now() + ":";
        const app = express();
        limiter = createRateLimiter({
            algorithm: "token-bucket",
            capacity: 2,
            refillRate: 1,
            store: "redis",
            redisUrl: "redis://localhost:6379",
            keyPrefix: uniquePrefix,
        });
        app.use(limiter);
        app.get("/test", (_req: Request, res: Response) => { res.json({ ok: true }); });
        server = app.listen(0);

        await new Promise((resolve) => setTimeout(resolve, 200));

        await makeRequest(server, "/test");
        await makeRequest(server, "/test");
        const result = await makeRequest(server, "/test");
        expect(result.status).toBe(429);
    });

    test("falls back to memory when Redis disconnects", async () => {
        const uniquePrefix = "gd:fallback:" + Date.now() + ":";
        const app = express();
        limiter = createRateLimiter({
            algorithm: "token-bucket",
            capacity: 5,
            refillRate: 1,
            store: "redis",
            redisUrl: "redis://localhost:6379",
            keyPrefix: uniquePrefix,
        });
        app.use(limiter);
        app.get("/test", (_req: Request, res: Response) => { res.json({ ok: true }); });
        server = app.listen(0);

        await new Promise((resolve) => setTimeout(resolve, 200));

        const verifyRedisWorking = await makeRequest(server, "/test");
        expect(verifyRedisWorking.status).toBe(200);

        const killer = new Redis("redis://localhost:6379");
        await killer.client("KILL", "SKIPME", "no");
        killer.disconnect();

        await new Promise((resolve) => setTimeout(resolve, 500));

        const fallbackResult = await makeRequest(server, "/test");
        expect(fallbackResult.status).toBe(200);
        expect(fallbackResult.headers["x-ratelimit-limit"]).toBe("5");
    });

    test("memory-only mode works unchanged", async () => {
        const app = express();
        limiter = createRateLimiter({
            algorithm: "token-bucket",
            capacity: 3,
            refillRate: 1,
            store: "memory",
        });
        app.use(limiter);
        app.get("/test", (_req: Request, res: Response) => { res.json({ ok: true }); });
        server = app.listen(0);

        const result = await makeRequest(server, "/test");
        expect(result.status).toBe(200);

        await makeRequest(server, "/test");
        await makeRequest(server, "/test");
        const denied = await makeRequest(server, "/test");
        expect(denied.status).toBe(429);
    });

    test("sliding window works with Redis", async () => {
        const uniquePrefix = "gd:sw:" + Date.now() + ":";
        const app = express();
        limiter = createRateLimiter({
            algorithm: "sliding-window",
            windowSize: 60,
            maxRequests: 3,
            store: "redis",
            redisUrl: "redis://localhost:6379",
            keyPrefix: uniquePrefix,
        });
        app.use(limiter);
        app.get("/test", (_req: Request, res: Response) => { res.json({ ok: true }); });
        server = app.listen(0);

        await new Promise((resolve) => setTimeout(resolve, 200));

        await makeRequest(server, "/test");
        await makeRequest(server, "/test");
        await makeRequest(server, "/test");
        const result = await makeRequest(server, "/test");
        expect(result.status).toBe(429);
    });
});
