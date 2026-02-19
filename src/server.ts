import express, { Request, Response } from "express";
import { createRateLimiter } from "./middleware/rateLimiter";

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

app.use("/api/data", createRateLimiter({
    algorithm: "token-bucket",
    capacity: 100,
    refillRate: 10,
    store: "redis",
    redisUrl: process.env.REDIS_URL || "redis://localhost:6379",
    keyPrefix: "rl:data:",
}));

app.use("/api/auth", createRateLimiter({
    algorithm: "token-bucket",
    capacity: 5,
    refillRate: 1,
    store: "memory",
}));

app.use("/api/search", createRateLimiter({
    algorithm: "sliding-window",
    windowSize: 60,
    maxRequests: 30,
    store: "memory",
}));

app.get("/api/data", (_req: Request, res: Response) => {
    res.json({ message: "General API data", timestamp: Date.now() });
});

app.post("/api/auth/login", (req: Request, res: Response) => {
    res.json({ message: "Login endpoint", timestamp: Date.now() });
});

app.get("/api/search", (req: Request, res: Response) => {
    const query = req.query.q || "";
    res.json({ message: "Search results", query: query, timestamp: Date.now() });
});

app.get("/health", (_req: Request, res: Response) => {
    res.json({ status: "ok", uptime: process.uptime() });
});

app.listen(PORT, () => {
    console.log(`RateGuard demo server running on port ${PORT}`);
    console.log(`  GET  /api/data    - Token Bucket (100 req, 10/sec refill)`);
    console.log(`  POST /api/auth/login - Token Bucket (5 req, 1/sec refill)`);
    console.log(`  GET  /api/search  - Sliding Window (30 req per 60sec)`);
    console.log(`  GET  /health      - Health check (no rate limit)`);
});
