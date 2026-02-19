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
