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
