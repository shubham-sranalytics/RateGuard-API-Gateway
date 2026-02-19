# RateGuard API Gateway — Design Document

Date: 2026-02-19
Approach: Pure Algorithm Focus (Approach A)

## Overview

A distributed rate limiter middleware for Express.js. Two algorithms implemented from scratch — Token Bucket and Sliding Window Counter. Two backing stores behind a common interface — Redis and In-Memory with graceful fallback.

## Core Algorithms

### Token Bucket

Tracks tokens per client key. Each request consumes 1 token. Tokens refill at a fixed rate using lazy refill — calculates tokens to add based on elapsed time since last check.

State per key: { tokens, lastRefillTime }

Flow:
1. Calculate elapsed time since lastRefillTime
2. Add (elapsed * refillRate) tokens, cap at capacity
3. If tokens >= 1 then consume 1 and ALLOW
4. If tokens < 1 then DENY (429)

Complexity: O(1) per request.

### Sliding Window Counter

Keeps two counters — current window and previous window. Weights the previous window based on how far into the current window we are.

State per key: { currentCount, previousCount, currentWindowStart }

Flow:
1. Check if current window has expired then rotate
2. Weight = 1 - (elapsedInCurrentWindow / windowSize)
3. estimatedCount = (previousCount * weight) + currentCount
4. If estimatedCount < maxRequests then increment currentCount and ALLOW
5. Else DENY (429)

Complexity: O(1) per request.

## Store Layer

### Interface

```
RateLimitStore:
  get(key: string) -> state or null
  set(key: string, state, ttlSeconds) -> void
  delete(key: string) -> void
```

### MemoryStore

Map with cleanup interval that removes expired keys every 60 seconds. async-mutex protects concurrent access during cleanup.

### RedisStore

Stores state as JSON string via SET key value EX ttl. ioredis for connection pooling. Redis handles expiry natively.

### Graceful Degradation

If Redis connection drops, middleware catches error and falls back to MemoryStore. Logs warning. Resumes Redis when connection recovers.

## Middleware

createRateLimiter(config) returns Express middleware.

Flow:
1. Extract client key via keyGenerator(req) — default: req.ip
2. Get current state from store
3. Run selected algorithm (token-bucket or sliding-window)
4. Set X-RateLimit-* response headers on every response
5. If allowed then call next()
6. If denied then respond 429 with Retry-After header

### Response Headers

Every response includes:
- X-RateLimit-Limit: max requests allowed
- X-RateLimit-Remaining: requests left
- X-RateLimit-Reset: unix timestamp when limit resets
- Retry-After: seconds until next request (429 only)

### Client Identification

Configurable keyGenerator function. Defaults to req.ip. Supports API key, custom combinations.

## Demo Server

Three routes with different configurations:
- GET /api/data — Token Bucket, 100 capacity, 10/sec refill
- POST /api/auth/login — Token Bucket, 5 capacity, 1/sec refill
- GET /api/search — Sliding Window, 30 requests per 60 seconds

## Testing

### Unit Tests (Jest)

- tokenBucket.test.ts: initial tokens, consumption, refill, deny when empty, capacity cap
- slidingWindow.test.ts: window rotation, weighted count, boundary precision, reset
- memoryStore.test.ts: get/set/delete, TTL expiry, cleanup interval
- redisStore.test.ts: get/set/delete via Redis, TTL, connection error handling
- rateLimiter.test.ts: middleware allow/deny, correct headers, key generator, fallback

### Load Test

Standalone script using raw http.request. No external load testing libraries.
- Configurable: target URL, duration, concurrency
- Spawns N concurrent workers via Promise.all
- Collects: allowed, denied, latencies
- Reports: throughput, p50, p99, allowed/denied ratio

## File Structure

```
rate-guard/
├── src/
│   ├── algorithms/
│   │   ├── tokenBucket.ts              ~80 lines
│   │   └── slidingWindowCounter.ts     ~90 lines
│   ├── store/
│   │   ├── store.ts                    ~15 lines (interface)
│   │   ├── memoryStore.ts              ~70 lines
│   │   └── redisStore.ts               ~70 lines
│   ├── middleware/
│   │   └── rateLimiter.ts              ~60 lines
│   ├── config/
│   │   └── rateLimitConfig.ts          ~30 lines (types)
│   └── server.ts                       ~50 lines
├── tests/
│   ├── tokenBucket.test.ts             ~80 lines
│   ├── slidingWindow.test.ts           ~80 lines
│   ├── memoryStore.test.ts             ~60 lines
│   ├── redisStore.test.ts              ~60 lines
│   ├── rateLimiter.test.ts             ~90 lines
│   └── loadTest.ts                     ~100 lines
├── docker-compose.yml
├── tsconfig.json
├── jest.config.ts
├── package.json
└── README.md
```

Total: ~450 lines source, ~470 lines tests, ~100 lines load test.

## Dependencies

Production: express, ioredis, async-mutex
Development: typescript, jest, ts-jest, @types/express, @types/node

## Tech Stack

- Node.js + TypeScript
- Express.js
- Redis (via ioredis)
- Jest for testing
- No rate-limiting libraries — all algorithms from scratch
