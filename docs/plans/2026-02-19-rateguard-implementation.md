# RateGuard API Gateway Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a distributed rate limiter middleware with Token Bucket and Sliding Window algorithms from scratch, backed by Redis and In-Memory stores.

**Architecture:** Express middleware that intercepts requests, identifies clients via configurable key generator, runs one of two rate limiting algorithms (Token Bucket or Sliding Window Counter), and allows or denies with standard headers. State is stored behind an interface with Redis (primary) and Memory (fallback) implementations.

**Tech Stack:** Node.js, TypeScript, Express.js, Redis (ioredis), async-mutex, Jest

---

### Task 1: Project Scaffolding

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `jest.config.ts`
- Create: `docker-compose.yml`
- Create: `.gitignore`

**Step 1: Initialize npm project and install dependencies**

Run:
```bash
cd /Users/shubham_more/Developer/RateGuard-API-Gateway
npm init -y
npm install express ioredis async-mutex
npm install -D typescript jest ts-jest @types/express @types/node @types/jest
npx tsc --init
```

**Step 2: Configure tsconfig.json**

Replace contents of `tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2020",
    "module": "commonjs",
    "lib": ["ES2020"],
    "outDir": "./dist",
    "rootDir": "./src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist", "tests"]
}
```

**Step 3: Configure Jest**

Create `jest.config.ts`:
```typescript
import type { Config } from "jest";

const config: Config = {
    preset: "ts-jest",
    testEnvironment: "node",
    roots: ["<rootDir>/tests"],
    testMatch: ["**/*.test.ts"],
    collectCoverageFrom: ["src/**/*.ts", "!src/server.ts"],
    coverageDirectory: "coverage",
    coverageThresholds: {
        global: {
            branches: 80,
            functions: 80,
            lines: 80,
            statements: 80,
        },
    },
};

export default config;
```

**Step 4: Create docker-compose.yml**

```yaml
version: "3.8"
services:
  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"
    command: redis-server --save "" --appendonly no
```

**Step 5: Create .gitignore**

```
node_modules/
dist/
coverage/
.env
```

**Step 6: Add scripts to package.json**

Update the `scripts` section in `package.json`:
```json
{
  "scripts": {
    "build": "tsc",
    "dev": "npx ts-node src/server.ts",
    "test": "jest",
    "test:coverage": "jest --coverage",
    "test:watch": "jest --watch",
    "loadtest": "npx ts-node tests/loadTest.ts"
  }
}
```

**Step 7: Create source directories**

Run:
```bash
mkdir -p src/algorithms src/store src/middleware src/config tests
```

**Step 8: Commit**

```bash
git add package.json tsconfig.json jest.config.ts docker-compose.yml .gitignore
git commit -m "chore: scaffold project with TypeScript, Jest, Docker, and dependencies"
```

---

### Task 2: Config Types

**Files:**
- Create: `src/config/rateLimitConfig.ts`

**Step 1: Write the config types**

This file defines the types used across all other modules. No tests needed — it is pure type definitions.

```typescript
import type { Request } from "express";

export interface TokenBucketConfig {
    algorithm: "token-bucket";
    capacity: number;
    refillRate: number;
}

export interface SlidingWindowConfig {
    algorithm: "sliding-window";
    windowSize: number;
    maxRequests: number;
}

export type AlgorithmConfig = TokenBucketConfig | SlidingWindowConfig;

export interface RateLimitConfig extends AlgorithmConfig {
    store: "redis" | "memory";
    redisUrl?: string;
    keyGenerator?: (req: Request) => string;
}

export interface TokenBucketState {
    tokens: number;
    lastRefillTime: number;
}

export interface SlidingWindowState {
    currentCount: number;
    previousCount: number;
    currentWindowStart: number;
}

export type RateLimitState = TokenBucketState | SlidingWindowState;

export interface RateLimitResult {
    allowed: boolean;
    limit: number;
    remaining: number;
    resetTime: number;
    retryAfter: number;
}
```

**Step 2: Commit**

```bash
git add src/config/rateLimitConfig.ts
git commit -m "feat: add rate limit configuration types"
```

---

### Task 3: Token Bucket Algorithm

**Files:**
- Create: `tests/tokenBucket.test.ts`
- Create: `src/algorithms/tokenBucket.ts`

**Step 1: Write the failing tests**

Create `tests/tokenBucket.test.ts`:
```typescript
import { TokenBucket } from "../src/algorithms/tokenBucket";

describe("TokenBucket", () => {
    let bucket: TokenBucket;

    beforeEach(() => {
        bucket = new TokenBucket(10, 2);
    });

    test("starts with full capacity", () => {
        const result = bucket.consume("user1", Date.now());
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(9);
        expect(result.limit).toBe(10);
    });

    test("consumes tokens on each request", () => {
        const now = Date.now();
        bucket.consume("user1", now);
        bucket.consume("user1", now);
        const result = bucket.consume("user1", now);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(7);
    });

    test("denies when tokens exhausted", () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            bucket.consume("user1", now);
        }
        const result = bucket.consume("user1", now);
        expect(result.allowed).toBe(false);
        expect(result.remaining).toBe(0);
        expect(result.retryAfter).toBeGreaterThan(0);
    });

    test("refills tokens after elapsed time", () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            bucket.consume("user1", now);
        }
        const later = now + 3000;
        const result = bucket.consume("user1", later);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(5);
    });

    test("caps tokens at capacity", () => {
        const now = Date.now();
        bucket.consume("user1", now);
        const muchLater = now + 60000;
        const result = bucket.consume("user1", muchLater);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(9);
    });

    test("tracks separate state per key", () => {
        const now = Date.now();
        bucket.consume("user1", now);
        bucket.consume("user1", now);
        const result1 = bucket.consume("user1", now);
        const result2 = bucket.consume("user2", now);
        expect(result1.remaining).toBe(7);
        expect(result2.remaining).toBe(9);
    });

    test("returns correct resetTime", () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            bucket.consume("user1", now);
        }
        const result = bucket.consume("user1", now);
        expect(result.resetTime).toBeGreaterThan(now);
    });
});
```

**Step 2: Run tests to verify they fail**

Run: `cd /Users/shubham_more/Developer/RateGuard-API-Gateway && npx jest tests/tokenBucket.test.ts --no-coverage`
Expected: FAIL — cannot find module `../src/algorithms/tokenBucket`

**Step 3: Write the implementation**

Create `src/algorithms/tokenBucket.ts`:
```typescript
import { TokenBucketState, RateLimitResult } from "../config/rateLimitConfig";

export class TokenBucket {
    private capacity: number;
    private refillRate: number;
    private buckets: Map<string, TokenBucketState>;

    constructor(capacity: number, refillRate: number) {
        this.capacity = capacity;
        this.refillRate = refillRate;
        this.buckets = new Map();
    }

    consume(key: string, now: number): RateLimitResult {
        let state = this.buckets.get(key);

        if (!state) {
            state = { tokens: this.capacity, lastRefillTime: now };
            this.buckets.set(key, state);
        }

        const elapsedSeconds = (now - state.lastRefillTime) / 1000;
        const tokensToAdd = elapsedSeconds * this.refillRate;
        state.tokens = Math.min(this.capacity, state.tokens + tokensToAdd);
        state.lastRefillTime = now;

        if (state.tokens >= 1) {
            state.tokens -= 1;
            return {
                allowed: true,
                limit: this.capacity,
                remaining: Math.floor(state.tokens),
                resetTime: now + Math.ceil((this.capacity - state.tokens) / this.refillRate) * 1000,
                retryAfter: 0,
            };
        }

        const waitSeconds = Math.ceil((1 - state.tokens) / this.refillRate);
        return {
            allowed: false,
            limit: this.capacity,
            remaining: 0,
            resetTime: now + Math.ceil(this.capacity / this.refillRate) * 1000,
            retryAfter: waitSeconds,
        };
    }

    getState(key: string): TokenBucketState | null {
        return this.buckets.get(key) || null;
    }

    reset(key: string): void {
        this.buckets.delete(key);
    }
}
```

**Step 4: Run tests to verify they pass**

Run: `cd /Users/shubham_more/Developer/RateGuard-API-Gateway && npx jest tests/tokenBucket.test.ts --no-coverage`
Expected: ALL PASS (7 tests)

**Step 5: Commit**

```bash
git add src/algorithms/tokenBucket.ts tests/tokenBucket.test.ts
git commit -m "feat: implement Token Bucket algorithm with lazy refill"
```

---

### Task 4: Sliding Window Counter Algorithm

**Files:**
- Create: `tests/slidingWindow.test.ts`
- Create: `src/algorithms/slidingWindowCounter.ts`

**Step 1: Write the failing tests**

Create `tests/slidingWindow.test.ts`:
```typescript
import { SlidingWindowCounter } from "../src/algorithms/slidingWindowCounter";

describe("SlidingWindowCounter", () => {
    let counter: SlidingWindowCounter;

    beforeEach(() => {
        counter = new SlidingWindowCounter(60, 10);
    });

    test("allows requests within limit", () => {
        const now = Date.now();
        const result = counter.consume("user1", now);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(9);
        expect(result.limit).toBe(10);
    });

    test("tracks request count accurately", () => {
        const now = Date.now();
        for (let i = 0; i < 5; i++) {
            counter.consume("user1", now);
        }
        const result = counter.consume("user1", now);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(4);
    });

    test("denies when limit reached", () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            counter.consume("user1", now);
        }
        const result = counter.consume("user1", now);
        expect(result.allowed).toBe(false);
        expect(result.remaining).toBe(0);
    });

    test("rotates window after windowSize expires", () => {
        const now = Date.now();
        for (let i = 0; i < 8; i++) {
            counter.consume("user1", now);
        }
        const nextWindow = now + 61000;
        const result = counter.consume("user1", nextWindow);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBeGreaterThanOrEqual(1);
    });

    test("weights previous window based on elapsed time", () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            counter.consume("user1", now);
        }
        const halfWindow = now + 30000;
        const result = counter.consume("user1", halfWindow);
        expect(result.allowed).toBe(false);
    });

    test("previous window weight decreases over time", () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            counter.consume("user1", now);
        }
        const nearEndOfWindow = now + 55000;
        const result = counter.consume("user1", nearEndOfWindow);
        expect(result.allowed).toBe(true);
    });

    test("tracks separate state per key", () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            counter.consume("user1", now);
        }
        const result = counter.consume("user2", now);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(9);
    });

    test("returns retryAfter when denied", () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            counter.consume("user1", now);
        }
        const result = counter.consume("user1", now);
        expect(result.retryAfter).toBeGreaterThan(0);
    });
});
```

**Step 2: Run tests to verify they fail**

Run: `cd /Users/shubham_more/Developer/RateGuard-API-Gateway && npx jest tests/slidingWindow.test.ts --no-coverage`
Expected: FAIL — cannot find module

**Step 3: Write the implementation**

Create `src/algorithms/slidingWindowCounter.ts`:
```typescript
import { SlidingWindowState, RateLimitResult } from "../config/rateLimitConfig";

export class SlidingWindowCounter {
    private windowSize: number;
    private maxRequests: number;
    private windows: Map<string, SlidingWindowState>;

    constructor(windowSizeSeconds: number, maxRequests: number) {
        this.windowSize = windowSizeSeconds * 1000;
        this.maxRequests = maxRequests;
        this.windows = new Map();
    }

    consume(key: string, now: number): RateLimitResult {
        let state = this.windows.get(key);

        if (!state) {
            state = { currentCount: 0, previousCount: 0, currentWindowStart: now };
            this.windows.set(key, state);
        }

        const elapsed = now - state.currentWindowStart;

        if (elapsed >= this.windowSize) {
            const windowsElapsed = Math.floor(elapsed / this.windowSize);
            if (windowsElapsed === 1) {
                state.previousCount = state.currentCount;
            } else {
                state.previousCount = 0;
            }
            state.currentCount = 0;
            state.currentWindowStart = state.currentWindowStart + windowsElapsed * this.windowSize;
        }

        const elapsedInCurrentWindow = now - state.currentWindowStart;
        const previousWeight = 1 - elapsedInCurrentWindow / this.windowSize;
        const estimatedCount = state.previousCount * previousWeight + state.currentCount;

        if (estimatedCount < this.maxRequests) {
            state.currentCount += 1;
            const newEstimate = state.previousCount * previousWeight + state.currentCount;
            const remaining = Math.max(0, Math.floor(this.maxRequests - newEstimate));
            const resetTime = state.currentWindowStart + this.windowSize;

            return {
                allowed: true,
                limit: this.maxRequests,
                remaining: remaining,
                resetTime: resetTime,
                retryAfter: 0,
            };
        }

        const resetTime = state.currentWindowStart + this.windowSize;
        const retryAfter = Math.ceil((resetTime - now) / 1000);

        return {
            allowed: false,
            limit: this.maxRequests,
            remaining: 0,
            resetTime: resetTime,
            retryAfter: retryAfter,
        };
    }

    getState(key: string): SlidingWindowState | null {
        return this.windows.get(key) || null;
    }

    reset(key: string): void {
        this.windows.delete(key);
    }
}
```

**Step 4: Run tests to verify they pass**

Run: `cd /Users/shubham_more/Developer/RateGuard-API-Gateway && npx jest tests/slidingWindow.test.ts --no-coverage`
Expected: ALL PASS (8 tests)

**Step 5: Commit**

```bash
git add src/algorithms/slidingWindowCounter.ts tests/slidingWindow.test.ts
git commit -m "feat: implement Sliding Window Counter with weighted previous window"
```

---

### Task 5: Store Interface + MemoryStore

**Files:**
- Create: `src/store/store.ts`
- Create: `src/store/memoryStore.ts`
- Create: `tests/memoryStore.test.ts`

**Step 1: Write the store interface**

Create `src/store/store.ts`:
```typescript
export interface RateLimitStore {
    get(key: string): Promise<string | null>;
    set(key: string, value: string, ttlSeconds: number): Promise<void>;
    delete(key: string): Promise<void>;
    disconnect(): Promise<void>;
}
```

**Step 2: Write the failing tests for MemoryStore**

Create `tests/memoryStore.test.ts`:
```typescript
import { MemoryStore } from "../src/store/memoryStore";

describe("MemoryStore", () => {
    let store: MemoryStore;

    beforeEach(() => {
        store = new MemoryStore();
    });

    afterEach(async () => {
        await store.disconnect();
    });

    test("returns null for non-existent key", async () => {
        const result = await store.get("missing");
        expect(result).toBeNull();
    });

    test("stores and retrieves a value", async () => {
        await store.set("key1", '{"tokens":10}', 60);
        const result = await store.get("key1");
        expect(result).toBe('{"tokens":10}');
    });

    test("deletes a key", async () => {
        await store.set("key1", '{"tokens":10}', 60);
        await store.delete("key1");
        const result = await store.get("key1");
        expect(result).toBeNull();
    });

    test("expires keys after TTL", async () => {
        await store.set("key1", '{"tokens":10}', 1);
        await new Promise((resolve) => setTimeout(resolve, 1100));
        const result = await store.get("key1");
        expect(result).toBeNull();
    });

    test("overwrites existing key", async () => {
        await store.set("key1", '{"tokens":10}', 60);
        await store.set("key1", '{"tokens":5}', 60);
        const result = await store.get("key1");
        expect(result).toBe('{"tokens":5}');
    });

    test("handles multiple keys independently", async () => {
        await store.set("key1", "value1", 60);
        await store.set("key2", "value2", 60);
        const result1 = await store.get("key1");
        const result2 = await store.get("key2");
        expect(result1).toBe("value1");
        expect(result2).toBe("value2");
    });
});
```

**Step 3: Run tests to verify they fail**

Run: `cd /Users/shubham_more/Developer/RateGuard-API-Gateway && npx jest tests/memoryStore.test.ts --no-coverage`
Expected: FAIL

**Step 4: Write MemoryStore implementation**

Create `src/store/memoryStore.ts`:
```typescript
import { Mutex } from "async-mutex";
import { RateLimitStore } from "./store";

interface StoreEntry {
    value: string;
    expiresAt: number;
}

export class MemoryStore implements RateLimitStore {
    private data: Map<string, StoreEntry>;
    private mutex: Mutex;
    private cleanupTimer: NodeJS.Timeout | null;

    constructor(cleanupIntervalMs: number = 60000) {
        this.data = new Map();
        this.mutex = new Mutex();
        this.cleanupTimer = setInterval(() => this.cleanup(), cleanupIntervalMs);
        if (this.cleanupTimer.unref) {
            this.cleanupTimer.unref();
        }
    }

    async get(key: string): Promise<string | null> {
        const entry = this.data.get(key);

        if (!entry) {
            return null;
        }

        if (Date.now() > entry.expiresAt) {
            this.data.delete(key);
            return null;
        }

        return entry.value;
    }

    async set(key: string, value: string, ttlSeconds: number): Promise<void> {
        const expiresAt = Date.now() + ttlSeconds * 1000;
        this.data.set(key, { value, expiresAt });
    }

    async delete(key: string): Promise<void> {
        this.data.delete(key);
    }

    async disconnect(): Promise<void> {
        if (this.cleanupTimer) {
            clearInterval(this.cleanupTimer);
            this.cleanupTimer = null;
        }
        this.data.clear();
    }

    private async cleanup(): Promise<void> {
        const release = await this.mutex.acquire();
        try {
            const now = Date.now();
            const keys = Array.from(this.data.keys());
            for (let i = 0; i < keys.length; i++) {
                const entry = this.data.get(keys[i]);
                if (entry && now > entry.expiresAt) {
                    this.data.delete(keys[i]);
                }
            }
        } finally {
            release();
        }
    }
}
```

**Step 5: Run tests to verify they pass**

Run: `cd /Users/shubham_more/Developer/RateGuard-API-Gateway && npx jest tests/memoryStore.test.ts --no-coverage`
Expected: ALL PASS (6 tests)

**Step 6: Commit**

```bash
git add src/store/store.ts src/store/memoryStore.ts tests/memoryStore.test.ts
git commit -m "feat: add store interface and MemoryStore with TTL expiry and cleanup"
```

---

### Task 6: RedisStore

**Files:**
- Create: `src/store/redisStore.ts`
- Create: `tests/redisStore.test.ts`

**Step 1: Write the failing tests**

Create `tests/redisStore.test.ts`:
```typescript
import { RedisStore } from "../src/store/redisStore";

describe("RedisStore", () => {
    let store: RedisStore;

    beforeAll(() => {
        store = new RedisStore("redis://localhost:6379");
    });

    afterAll(async () => {
        await store.disconnect();
    });

    beforeEach(async () => {
        await store.delete("test:key1");
        await store.delete("test:key2");
    });

    test("returns null for non-existent key", async () => {
        const result = await store.get("test:missing");
        expect(result).toBeNull();
    });

    test("stores and retrieves a value", async () => {
        await store.set("test:key1", '{"tokens":10}', 60);
        const result = await store.get("test:key1");
        expect(result).toBe('{"tokens":10}');
    });

    test("deletes a key", async () => {
        await store.set("test:key1", '{"tokens":10}', 60);
        await store.delete("test:key1");
        const result = await store.get("test:key1");
        expect(result).toBeNull();
    });

    test("expires keys after TTL", async () => {
        await store.set("test:key1", '{"tokens":10}', 1);
        await new Promise((resolve) => setTimeout(resolve, 1100));
        const result = await store.get("test:key1");
        expect(result).toBeNull();
    });

    test("overwrites existing key", async () => {
        await store.set("test:key1", '{"tokens":10}', 60);
        await store.set("test:key1", '{"tokens":5}', 60);
        const result = await store.get("test:key1");
        expect(result).toBe('{"tokens":5}');
    });

    test("reports connection status", () => {
        expect(store.isConnected()).toBe(true);
    });
});
```

**Step 2: Run tests to verify they fail**

Run: `cd /Users/shubham_more/Developer/RateGuard-API-Gateway && npx jest tests/redisStore.test.ts --no-coverage`
Expected: FAIL — cannot find module

**Note:** These tests require Redis running. Run `docker-compose up -d` before running.

**Step 3: Write RedisStore implementation**

Create `src/store/redisStore.ts`:
```typescript
import Redis from "ioredis";
import { RateLimitStore } from "./store";

export class RedisStore implements RateLimitStore {
    private client: Redis;
    private connected: boolean;

    constructor(redisUrl: string) {
        this.connected = false;
        this.client = new Redis(redisUrl, {
            maxRetriesPerRequest: 3,
            lazyConnect: false,
            retryStrategy(times: number): number | null {
                if (times > 5) {
                    return null;
                }
                return Math.min(times * 200, 2000);
            },
        });

        this.client.on("connect", () => {
            this.connected = true;
        });

        this.client.on("error", () => {
            this.connected = false;
        });

        this.client.on("close", () => {
            this.connected = false;
        });
    }

    async get(key: string): Promise<string | null> {
        const value = await this.client.get(key);
        return value;
    }

    async set(key: string, value: string, ttlSeconds: number): Promise<void> {
        await this.client.set(key, value, "EX", ttlSeconds);
    }

    async delete(key: string): Promise<void> {
        await this.client.del(key);
    }

    async disconnect(): Promise<void> {
        await this.client.quit();
        this.connected = false;
    }

    isConnected(): boolean {
        return this.connected;
    }
}
```

**Step 4: Start Redis and run tests**

Run:
```bash
cd /Users/shubham_more/Developer/RateGuard-API-Gateway && docker-compose up -d && sleep 2 && npx jest tests/redisStore.test.ts --no-coverage
```
Expected: ALL PASS (6 tests)

**Step 5: Commit**

```bash
git add src/store/redisStore.ts tests/redisStore.test.ts
git commit -m "feat: add RedisStore with ioredis, TTL, and connection tracking"
```

---

### Task 7: Rate Limiter Middleware

**Files:**
- Create: `src/middleware/rateLimiter.ts`
- Create: `tests/rateLimiter.test.ts`

**Step 1: Write the failing tests**

Create `tests/rateLimiter.test.ts`:
```typescript
import express, { Request, Response } from "express";
import http from "http";
import { createRateLimiter } from "../src/middleware/rateLimiter";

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

    afterEach((done) => {
        if (server) {
            server.close(done);
        } else {
            done();
        }
    });

    test("allows requests within token bucket limit", async () => {
        app = express();
        app.use(createRateLimiter({ algorithm: "token-bucket", capacity: 5, refillRate: 1, store: "memory" }));
        app.get("/test", (_req: Request, res: Response) => { res.json({ ok: true }); });
        server = app.listen(0);

        const result = await makeRequest(server, "/test");
        expect(result.status).toBe(200);
        expect(result.headers["x-ratelimit-limit"]).toBe("5");
        expect(result.headers["x-ratelimit-remaining"]).toBe("4");
    });

    test("returns 429 when token bucket exhausted", async () => {
        app = express();
        app.use(createRateLimiter({ algorithm: "token-bucket", capacity: 2, refillRate: 1, store: "memory" }));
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
        app.use(createRateLimiter({ algorithm: "sliding-window", windowSize: 60, maxRequests: 5, store: "memory" }));
        app.get("/test", (_req: Request, res: Response) => { res.json({ ok: true }); });
        server = app.listen(0);

        const result = await makeRequest(server, "/test");
        expect(result.status).toBe(200);
        expect(result.headers["x-ratelimit-limit"]).toBe("5");
    });

    test("returns 429 when sliding window limit reached", async () => {
        app = express();
        app.use(createRateLimiter({ algorithm: "sliding-window", windowSize: 60, maxRequests: 2, store: "memory" }));
        app.get("/test", (_req: Request, res: Response) => { res.json({ ok: true }); });
        server = app.listen(0);

        await makeRequest(server, "/test");
        await makeRequest(server, "/test");
        const result = await makeRequest(server, "/test");
        expect(result.status).toBe(429);
    });

    test("uses custom keyGenerator", async () => {
        app = express();
        app.use(createRateLimiter({
            algorithm: "token-bucket", capacity: 1, refillRate: 1, store: "memory",
            keyGenerator: (req: Request) => req.headers["x-api-key"] as string || "anonymous",
        }));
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
        app.use(createRateLimiter({ algorithm: "token-bucket", capacity: 5, refillRate: 1, store: "memory" }));
        app.get("/test", (_req: Request, res: Response) => { res.json({ ok: true }); });
        server = app.listen(0);

        const result = await makeRequest(server, "/test");
        expect(result.headers["x-ratelimit-reset"]).toBeDefined();
        const resetTime = parseInt(result.headers["x-ratelimit-reset"] as string);
        expect(resetTime).toBeGreaterThan(Math.floor(Date.now() / 1000));
    });
});
```

**Step 2: Run tests to verify they fail**

Run: `cd /Users/shubham_more/Developer/RateGuard-API-Gateway && npx jest tests/rateLimiter.test.ts --no-coverage`
Expected: FAIL

**Step 3: Write the middleware implementation**

Create `src/middleware/rateLimiter.ts`:
```typescript
import { Request, Response, NextFunction } from "express";
import { RateLimitConfig, RateLimitResult } from "../config/rateLimitConfig";
import { TokenBucket } from "../algorithms/tokenBucket";
import { SlidingWindowCounter } from "../algorithms/slidingWindowCounter";
import { MemoryStore } from "../store/memoryStore";
import { RateLimitStore } from "../store/store";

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
```

**Step 4: Run tests to verify they pass**

Run: `cd /Users/shubham_more/Developer/RateGuard-API-Gateway && npx jest tests/rateLimiter.test.ts --no-coverage`
Expected: ALL PASS (6 tests)

**Step 5: Commit**

```bash
git add src/middleware/rateLimiter.ts tests/rateLimiter.test.ts
git commit -m "feat: add rate limiter Express middleware with header injection"
```

---

### Task 8: Demo Server

**Files:**
- Create: `src/server.ts`

**Step 1: Write the demo server**

Create `src/server.ts`:
```typescript
import express, { Request, Response } from "express";
import { createRateLimiter } from "./middleware/rateLimiter";

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

app.use("/api/data", createRateLimiter({
    algorithm: "token-bucket",
    capacity: 100,
    refillRate: 10,
    store: "memory",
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
```

**Step 2: Verify it starts**

Run: `cd /Users/shubham_more/Developer/RateGuard-API-Gateway && timeout 3 npx ts-node src/server.ts || true`
Expected: Server starts and prints route info

**Step 3: Commit**

```bash
git add src/server.ts
git commit -m "feat: add demo Express server with three rate-limited routes"
```

---

### Task 9: Load Test Script

**Files:**
- Create: `tests/loadTest.ts`

**Step 1: Write the load test**

Create `tests/loadTest.ts`:
```typescript
import http from "http";

interface LoadTestConfig {
    targetUrl: string;
    durationSeconds: number;
    concurrency: number;
}

interface LoadTestResult {
    totalRequests: number;
    allowedCount: number;
    deniedCount: number;
    errorCount: number;
    latencies: number[];
    durationMs: number;
}

function sendRequest(hostname: string, port: number, path: string): Promise<{ status: number; latencyMs: number }> {
    return new Promise((resolve, reject) => {
        const startTime = Date.now();
        const req = http.request({ hostname, port, path, method: "GET" }, (res) => {
            res.on("data", () => {});
            res.on("end", () => {
                resolve({ status: res.statusCode || 0, latencyMs: Date.now() - startTime });
            });
        });
        req.on("error", reject);
        req.setTimeout(5000, () => {
            req.destroy();
            reject(new Error("timeout"));
        });
        req.end();
    });
}

async function runWorker(hostname: string, port: number, path: string, endTime: number): Promise<{ allowed: number; denied: number; errors: number; latencies: number[] }> {
    let allowed = 0;
    let denied = 0;
    let errors = 0;
    const latencies: number[] = [];

    while (Date.now() < endTime) {
        try {
            const result = await sendRequest(hostname, port, path);
            latencies.push(result.latencyMs);
            if (result.status === 200) {
                allowed += 1;
            } else if (result.status === 429) {
                denied += 1;
            }
        } catch {
            errors += 1;
        }
    }

    return { allowed, denied, errors, latencies };
}

function calculatePercentile(sortedValues: number[], percentile: number): number {
    if (sortedValues.length === 0) {
        return 0;
    }
    const index = Math.ceil((percentile / 100) * sortedValues.length) - 1;
    return sortedValues[Math.max(0, index)];
}

async function runLoadTest(config: LoadTestConfig): Promise<void> {
    const url = new URL(config.targetUrl);
    const hostname = url.hostname;
    const port = parseInt(url.port) || 80;
    const path = url.pathname;

    console.log("");
    console.log("RateGuard Load Test");
    console.log("────────────────────");
    console.log(`Target:      ${config.targetUrl}`);
    console.log(`Duration:    ${config.durationSeconds}s`);
    console.log(`Concurrency: ${config.concurrency}`);
    console.log("");
    console.log("Running...");

    const startTime = Date.now();
    const endTime = startTime + config.durationSeconds * 1000;

    const workers: Promise<{ allowed: number; denied: number; errors: number; latencies: number[] }>[] = [];
    for (let i = 0; i < config.concurrency; i++) {
        workers.push(runWorker(hostname, port, path, endTime));
    }

    const results = await Promise.all(workers);

    const totalDurationMs = Date.now() - startTime;
    let totalAllowed = 0;
    let totalDenied = 0;
    let totalErrors = 0;
    const allLatencies: number[] = [];

    for (let i = 0; i < results.length; i++) {
        totalAllowed += results[i].allowed;
        totalDenied += results[i].denied;
        totalErrors += results[i].errors;
        for (let j = 0; j < results[i].latencies.length; j++) {
            allLatencies.push(results[i].latencies[j]);
        }
    }

    allLatencies.sort((a, b) => a - b);

    const totalRequests = totalAllowed + totalDenied + totalErrors;
    const throughput = Math.round(totalRequests / (totalDurationMs / 1000));
    const p50 = calculatePercentile(allLatencies, 50);
    const p99 = calculatePercentile(allLatencies, 99);
    const avgLatency = allLatencies.length > 0
        ? (allLatencies.reduce((sum, val) => sum + val, 0) / allLatencies.length).toFixed(1)
        : "0";

    console.log("");
    console.log("Results:");
    console.log(`  Total Requests:  ${totalRequests.toLocaleString()}`);
    console.log(`  Throughput:      ${throughput.toLocaleString()} req/sec`);
    console.log(`  Allowed:         ${totalAllowed.toLocaleString()} (${((totalAllowed / totalRequests) * 100).toFixed(1)}%)`);
    console.log(`  Rate Limited:    ${totalDenied.toLocaleString()} (${((totalDenied / totalRequests) * 100).toFixed(1)}%)`);
    console.log(`  Errors:          ${totalErrors.toLocaleString()}`);
    console.log(`  Avg Latency:     ${avgLatency}ms`);
    console.log(`  p50 Latency:     ${p50}ms`);
    console.log(`  p99 Latency:     ${p99}ms`);
    console.log("");
}

const targetUrl = process.argv[2] || "http://localhost:3000/api/data";
const durationSeconds = parseInt(process.argv[3] || "10");
const concurrency = parseInt(process.argv[4] || "50");

runLoadTest({ targetUrl, durationSeconds, concurrency });
```

**Step 2: Commit**

```bash
git add tests/loadTest.ts
git commit -m "feat: add raw HTTP load test script with percentile reporting"
```

---

### Task 10: Run Full Test Suite and Verify

**Step 1: Run all unit tests**

Run: `cd /Users/shubham_more/Developer/RateGuard-API-Gateway && npx jest --no-coverage`
Expected: ALL PASS (27 tests across 5 suites)

**Step 2: Run with coverage**

Run: `cd /Users/shubham_more/Developer/RateGuard-API-Gateway && npx jest --coverage`
Expected: 80%+ coverage across all files

**Step 3: Build TypeScript**

Run: `cd /Users/shubham_more/Developer/RateGuard-API-Gateway && npx tsc --noEmit`
Expected: No type errors

**Step 4: Commit any fixes if needed, then final commit**

```bash
git add -A
git commit -m "chore: verify full test suite and type checking pass"
```

---

## Summary

| Task | What | Files | Tests |
|------|------|-------|-------|
| 1 | Project scaffolding | 5 config files | — |
| 2 | Config types | 1 file | — |
| 3 | Token Bucket algorithm | 1 src + 1 test | 7 tests |
| 4 | Sliding Window Counter | 1 src + 1 test | 8 tests |
| 5 | Store interface + MemoryStore | 2 src + 1 test | 6 tests |
| 6 | RedisStore | 1 src + 1 test | 6 tests |
| 7 | Rate limiter middleware | 1 src + 1 test | 6 tests |
| 8 | Demo server | 1 src | — |
| 9 | Load test script | 1 file | — |
| 10 | Full verification | — | all 33 tests |

**Total: 9 source files, 5 test files, 1 load test, 33 unit tests**
