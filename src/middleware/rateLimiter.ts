import { Request, Response, NextFunction } from "express";
import Redis from "ioredis";
import { RateLimitConfig, RateLimitResult } from "../config/rateLimitConfig";
import { TokenBucket } from "../algorithms/tokenBucket";
import { SlidingWindowCounter } from "../algorithms/slidingWindowCounter";
import { DistributedTokenBucket } from "../algorithms/distributedTokenBucket";
import { DistributedSlidingWindow } from "../algorithms/distributedSlidingWindow";
import { RedisStore } from "../store/redisStore";

export interface RateLimiterMiddleware {
    (req: Request, res: Response, next: NextFunction): void | Promise<void>;
    close: () => Promise<void>;
}

export function createRateLimiter(config: RateLimitConfig): RateLimiterMiddleware {
    const keyGenerator = config.keyGenerator || ((req: Request) => req.ip || "unknown");
    const keyPrefix = config.keyPrefix || "rl:";

    if (config.store === "memory") {
        return createMemoryMiddleware(config, keyGenerator);
    }

    return createRedisMiddleware(config, keyGenerator, keyPrefix);
}

function createMemoryMiddleware(
    config: RateLimitConfig,
    keyGenerator: (req: Request) => string,
): RateLimiterMiddleware {
    const algorithm = buildLocalAlgorithm(config);

    const middleware = function rateLimiterMiddleware(req: Request, res: Response, next: NextFunction): void {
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
    } as RateLimiterMiddleware;

    middleware.close = async () => {};

    return middleware;
}

function createRedisMiddleware(
    config: RateLimitConfig,
    keyGenerator: (req: Request) => string,
    keyPrefix: string,
): RateLimiterMiddleware {
    const redisUrl = config.redisUrl || "redis://localhost:6379";
    const redisStore = new RedisStore(redisUrl);
    const client = redisStore.getClient();

    const distributedAlgorithm = buildDistributedAlgorithm(config, client);
    const localAlgorithm = buildLocalAlgorithm(config);

    let usingRedis = false;

    redisStore.onEvent("close", () => {
        usingRedis = false;
    });

    redisStore.onEvent("error", () => {
        usingRedis = false;
    });

    redisStore.onEvent("ready", () => {
        usingRedis = true;
    });

    const middleware = async function rateLimiterMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
        const clientKey = keyPrefix + keyGenerator(req);
        const now = Date.now();
        let result: RateLimitResult;

        if (usingRedis) {
            try {
                result = await distributedAlgorithm.consume(clientKey, now);
            } catch {
                usingRedis = false;
                result = localAlgorithm.consume(clientKey, now);
            }
        } else {
            result = localAlgorithm.consume(clientKey, now);
        }

        setResponseHeaders(res, result);

        if (result.allowed) {
            next();
            return;
        }

        res.status(429).json({
            error: "Too Many Requests",
            retryAfter: result.retryAfter,
        });
    } as RateLimiterMiddleware;

    middleware.close = async () => {
        await redisStore.disconnect();
    };

    return middleware;
}

function buildLocalAlgorithm(config: RateLimitConfig): TokenBucket | SlidingWindowCounter {
    if (config.algorithm === "token-bucket") {
        return new TokenBucket(config.capacity, config.refillRate);
    }
    return new SlidingWindowCounter(config.windowSize, config.maxRequests);
}

function buildDistributedAlgorithm(
    config: RateLimitConfig,
    client: Redis,
): DistributedTokenBucket | DistributedSlidingWindow {
    if (config.algorithm === "token-bucket") {
        return new DistributedTokenBucket(client, config.capacity, config.refillRate);
    }
    return new DistributedSlidingWindow(client, config.windowSize, config.maxRequests);
}

function setResponseHeaders(res: Response, result: RateLimitResult): void {
    res.setHeader("X-RateLimit-Limit", result.limit);
    res.setHeader("X-RateLimit-Remaining", result.remaining);
    res.setHeader("X-RateLimit-Reset", Math.ceil(result.resetTime / 1000));

    if (!result.allowed) {
        res.setHeader("Retry-After", result.retryAfter);
    }
}
