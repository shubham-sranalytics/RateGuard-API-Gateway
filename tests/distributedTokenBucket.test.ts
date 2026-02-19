import Redis from "ioredis";
import { DistributedTokenBucket } from "../src/algorithms/distributedTokenBucket";

describe("DistributedTokenBucket", () => {
    let client: Redis;
    let bucket: DistributedTokenBucket;

    beforeAll(() => {
        client = new Redis("redis://localhost:6379");
    });

    afterAll(() => {
        client.disconnect();
    });

    beforeEach(async () => {
        bucket = new DistributedTokenBucket(client, 10, 2);
        await client.del("dtb:user1");
        await client.del("dtb:user2");
    });

    test("allows requests within capacity", async () => {
        const now = Date.now();
        const result = await bucket.consume("dtb:user1", now);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(9);
        expect(result.limit).toBe(10);
    });

    test("consumes tokens on each request", async () => {
        const now = Date.now();
        await bucket.consume("dtb:user1", now);
        await bucket.consume("dtb:user1", now);
        const result = await bucket.consume("dtb:user1", now);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(7);
    });

    test("denies when tokens exhausted", async () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            await bucket.consume("dtb:user1", now);
        }
        const result = await bucket.consume("dtb:user1", now);
        expect(result.allowed).toBe(false);
        expect(result.remaining).toBe(0);
        expect(result.retryAfter).toBeGreaterThan(0);
    });

    test("refills tokens after elapsed time", async () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            await bucket.consume("dtb:user1", now);
        }
        const later = now + 3000;
        const result = await bucket.consume("dtb:user1", later);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(5);
    });

    test("caps tokens at capacity", async () => {
        const now = Date.now();
        await bucket.consume("dtb:user1", now);
        const muchLater = now + 60000;
        const result = await bucket.consume("dtb:user1", muchLater);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(9);
    });

    test("tracks separate keys independently", async () => {
        const now = Date.now();
        await bucket.consume("dtb:user1", now);
        await bucket.consume("dtb:user1", now);
        await bucket.consume("dtb:user1", now);
        const result1 = await bucket.consume("dtb:user1", now);
        const result2 = await bucket.consume("dtb:user2", now);
        expect(result1.remaining).toBe(6);
        expect(result2.remaining).toBe(9);
    });

    test("returns retryAfter when denied", async () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            await bucket.consume("dtb:user1", now);
        }
        const result = await bucket.consume("dtb:user1", now);
        expect(result.allowed).toBe(false);
        expect(result.retryAfter).toBe(1);
    });

    test("returns resetTime in the future when denied", async () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            await bucket.consume("dtb:user1", now);
        }
        const result = await bucket.consume("dtb:user1", now);
        expect(result.resetTime).toBeGreaterThan(now);
    });

    test("atomic concurrent access allows exactly capacity requests", async () => {
        const now = Date.now();
        const concurrentBucket = new DistributedTokenBucket(client, 10, 0);
        const testKey = "dtb:concurrent:" + now;

        const promises: Promise<{ allowed: boolean }>[] = [];
        for (let i = 0; i < 20; i++) {
            promises.push(concurrentBucket.consume(testKey, now));
        }

        const results = await Promise.all(promises);

        let allowedCount = 0;
        let deniedCount = 0;
        for (let i = 0; i < results.length; i++) {
            if (results[i].allowed) {
                allowedCount++;
            } else {
                deniedCount++;
            }
        }

        expect(allowedCount).toBe(10);
        expect(deniedCount).toBe(10);
    });
});
