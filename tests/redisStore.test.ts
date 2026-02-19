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

    test("reports disconnected after disconnect", async () => {
        const tempStore = new RedisStore("redis://localhost:6379");
        // Wait a moment for the connection to establish
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(tempStore.isConnected()).toBe(true);
        await tempStore.disconnect();
        expect(tempStore.isConnected()).toBe(false);
    });

    test("handles multiple keys independently", async () => {
        await store.set("test:key1", "value1", 60);
        await store.set("test:key2", "value2", 60);
        const result1 = await store.get("test:key1");
        const result2 = await store.get("test:key2");
        expect(result1).toBe("value1");
        expect(result2).toBe("value2");
    });
});
