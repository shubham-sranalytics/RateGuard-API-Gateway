import { Request, Response, NextFunction } from "express";
import { RateLimitConfig, RateLimitResult } from "../config/rateLimitConfig";
import { TokenBucket } from "../algorithms/tokenBucket";
import { SlidingWindowCounter } from "../algorithms/slidingWindowCounter";

export function createRateLimiter(config: RateLimitConfig) {
    const keyGenerator = config.keyGenerator || ((req: Request) => req.ip || "unknown");
    let algorithm: TokenBucket | SlidingWindowCounter;

    if (config.algorithm === "token-bucket") {
        algorithm = new TokenBucket(config.capacity, config.refillRate);
    } else {
        algorithm = new SlidingWindowCounter(config.windowSize, config.maxRequests);
    }

    return function rateLimiterMiddleware(req: Request, res: Response, next: NextFunction): void {
        const key = keyGenerator(req);
        const now = Date.now();
        const result = algorithm.consume(key, now);

        setResponseHeaders(res, result);

        if (result.allowed) {
            next();
            return;
        }

        res.status(429).json({
            error: "Too Many Requests",
            retryAfter: result.retryAfter,
        });
    };
}

function setResponseHeaders(res: Response, result: RateLimitResult): void {
    res.setHeader("X-RateLimit-Limit", result.limit);
    res.setHeader("X-RateLimit-Remaining", result.remaining);
    res.setHeader("X-RateLimit-Reset", Math.ceil(result.resetTime / 1000));

    if (!result.allowed) {
        res.setHeader("Retry-After", result.retryAfter);
    }
}
