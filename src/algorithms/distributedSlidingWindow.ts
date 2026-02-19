import Redis from "ioredis";
import { RateLimitResult } from "../config/rateLimitConfig";

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local maxRequests = tonumber(ARGV[1])
local windowSize = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local ttl = tonumber(ARGV[4])

local state = redis.call('GET', key)
local currentCount
local previousCount
local currentWindowStart

if state then
    local decoded = cjson.decode(state)
    currentCount = tonumber(decoded.c)
    previousCount = tonumber(decoded.p)
    currentWindowStart = tonumber(decoded.s)
else
    currentCount = 0
    previousCount = 0
    currentWindowStart = now
end

local elapsed = now - currentWindowStart

if elapsed >= windowSize then
    local windowsElapsed = math.floor(elapsed / windowSize)
    if windowsElapsed == 1 then
        previousCount = currentCount
    else
        previousCount = 0
    end
    currentCount = 0
    currentWindowStart = currentWindowStart + windowsElapsed * windowSize
end

local elapsedInCurrentWindow = now - currentWindowStart
local previousWeight = 1 - elapsedInCurrentWindow / windowSize
local estimatedCount = previousCount * previousWeight + currentCount

if estimatedCount < maxRequests then
    currentCount = currentCount + 1
    local newEstimate = previousCount * previousWeight + currentCount
    local remaining = math.max(0, math.floor(maxRequests - newEstimate))
    local resetTime = currentWindowStart + windowSize
    local updated = cjson.encode({c = currentCount, p = previousCount, s = currentWindowStart})
    redis.call('SET', key, updated, 'EX', ttl)
    return {1, maxRequests, remaining, resetTime, 0}
end

local resetTime = currentWindowStart + windowSize
local retryAfter = math.ceil((resetTime - now) / 1000)
local updated = cjson.encode({c = currentCount, p = previousCount, s = currentWindowStart})
redis.call('SET', key, updated, 'EX', ttl)
return {0, maxRequests, 0, resetTime, retryAfter}
`;

export class DistributedSlidingWindow {
    private client: Redis;
    private maxRequests: number;
    private windowSizeMs: number;
    private ttlSeconds: number;

    constructor(client: Redis, windowSizeSeconds: number, maxRequests: number) {
        this.client = client;
        this.maxRequests = maxRequests;
        this.windowSizeMs = windowSizeSeconds * 1000;
        this.ttlSeconds = windowSizeSeconds * 2 + 10;
    }

    async consume(key: string, now: number): Promise<RateLimitResult> {
        const rawResult = await this.client.eval(
            SLIDING_WINDOW_LUA,
            1,
            key,
            this.maxRequests,
            this.windowSizeMs,
            now,
            this.ttlSeconds,
        ) as number[];

        return {
            allowed: rawResult[0] === 1,
            limit: rawResult[1],
            remaining: rawResult[2],
            resetTime: rawResult[3],
            retryAfter: rawResult[4],
        };
    }
}
