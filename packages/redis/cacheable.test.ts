import { describe, expect, it, beforeEach, mock } from "bun:test";

// Create mock Redis before importing cacheable
const mockRedis = {
	get: mock(() => Promise.resolve(null)),
	setex: mock(() => Promise.resolve("OK")),
	ttl: mock(() => Promise.resolve(60)),
};

// Mock the redis module before importing cacheable
mock.module("./redis", () => ({
	getRedisCache: () => mockRedis,
	redis: mockRedis,
}));

// Now import cacheable after mocking
const { cacheable } = await import("./cacheable");

describe("cacheable", () => {
	beforeEach(() => {
		// Reset mocks before each test
		mockRedis.get.mockReset();
		mockRedis.setex.mockReset();
		mockRedis.ttl.mockReset();

		// Set default implementations
		mockRedis.get.mockImplementation(() => Promise.resolve(null));
		mockRedis.setex.mockImplementation(() => Promise.resolve("OK"));
		mockRedis.ttl.mockImplementation(() => Promise.resolve(60));
	});

	describe("basic caching", () => {
		it("returns cached value on hit", async () => {
			mockRedis.get.mockResolvedValue(JSON.stringify({ id: 1 }));

			const fn = async (id: number) => ({ id, fresh: true });
			const cached = cacheable(fn, 60);

			const result = await cached(1);

			expect(result).toEqual({ id: 1 });
			expect(mockRedis.get).toHaveBeenCalled();
		});

		it("executes function and caches on miss", async () => {
			const fn = mock(async (id: number) => ({ id, data: "fresh" }));
			const cached = cacheable(fn, 60);

			const result = await cached(42);

			expect(result).toEqual({ id: 42, data: "fresh" });
			expect(fn).toHaveBeenCalledWith(42);
			expect(mockRedis.setex).toHaveBeenCalled();
		});

		it("uses correct TTL from options", async () => {
			const fn = async () => ({ data: "test" });
			const cached = cacheable(fn, 300);

			await cached();

			expect(mockRedis.setex).toHaveBeenCalledWith(
				expect.any(String),
				300,
				expect.any(String)
			);
		});

		it("uses TTL from options object", async () => {
			const fn = async () => ({ data: "test" });
			const cached = cacheable(fn, { expireInSec: 120 });

			await cached();

			expect(mockRedis.setex).toHaveBeenCalledWith(
				expect.any(String),
				120,
				expect.any(String)
			);
		});
	});

	describe("cache key generation", () => {
		it("generates key from function name", async () => {
			async function myNamedFunction() {
				return { result: true };
			}
			const cached = cacheable(myNamedFunction, 60);

			await cached();

			expect(mockRedis.get).toHaveBeenCalledWith(
				expect.stringContaining("cacheable:myNamedFunction:")
			);
		});

		it("uses custom prefix when provided", async () => {
			const fn = async () => ({ result: true });
			const cached = cacheable(fn, { expireInSec: 60, prefix: "custom-prefix" });

			await cached();

			expect(mockRedis.get).toHaveBeenCalledWith(
				expect.stringContaining("cacheable:custom-prefix:")
			);
		});

		it("generates unique keys for different arguments", async () => {
			const fn = async (a: number, b: string) => ({ a, b });
			const cached = cacheable(fn, 60);

			await cached(1, "hello");
			await cached(2, "world");

			const calls = mockRedis.get.mock.calls;
			expect(calls[0][0]).not.toBe(calls[1][0]);
		});

		it("generates same key for same arguments", async () => {
			const fn = async (id: number) => ({ id });
			const cached = cacheable(fn, 60);

			await cached(42);
			await cached(42);

			const calls = mockRedis.get.mock.calls;
			expect(calls[0][0]).toBe(calls[1][0]);
		});

		it("handles object arguments deterministically", async () => {
			const fn = async (opts: { a: number; b: string }) => opts;
			const cached = cacheable(fn, 60);

			// Same object properties in different order should generate same key
			await cached({ a: 1, b: "test" });
			await cached({ b: "test", a: 1 });

			const calls = mockRedis.get.mock.calls;
			expect(calls[0][0]).toBe(calls[1][0]);
		});

		it("handles array arguments", async () => {
			const fn = async (ids: number[]) => ids;
			const cached = cacheable(fn, 60);

			await cached([1, 2, 3]);

			expect(mockRedis.get).toHaveBeenCalledWith(
				expect.stringContaining("[1,2,3]")
			);
		});

		it("handles null and undefined arguments", async () => {
			const fn = async (a: null, b: undefined) => ({ a, b });
			const cached = cacheable(fn, 60);

			await cached(null, undefined);

			expect(mockRedis.get).toHaveBeenCalled();
		});

		it("handles boolean arguments", async () => {
			const fn = async (flag: boolean) => ({ flag });
			const cached = cacheable(fn, 60);

			await cached(true);
			await cached(false);

			const calls = mockRedis.get.mock.calls;
			expect(calls[0][0]).not.toBe(calls[1][0]);
		});

		it("exposes getKey method", async () => {
			const fn = async (id: number) => ({ id });
			const cached = cacheable(fn, 60);

			const key = cached.getKey(42);

			expect(key).toContain("cacheable:");
			expect(key).toContain("42");
		});
	});

	describe("Date deserialization", () => {
		it("deserializes ISO date strings to Date objects", async () => {
			const dateStr = "2024-01-15T10:30:00.000Z";
			mockRedis.get.mockResolvedValue(JSON.stringify({ createdAt: dateStr }));

			const fn = async () => ({ createdAt: new Date() });
			const cached = cacheable(fn, 60);

			const result = await cached();

			expect(result.createdAt).toBeInstanceOf(Date);
			expect(result.createdAt.toISOString()).toBe(dateStr);
		});

		it("deserializes nested date strings", async () => {
			const dateStr = "2024-06-20T15:45:30.123Z";
			mockRedis.get.mockResolvedValue(
				JSON.stringify({
					user: {
						profile: {
							lastLogin: dateStr,
						},
					},
				})
			);

			const fn = async () => ({});
			const cached = cacheable(fn, 60);

			const result = (await cached()) as {
				user: { profile: { lastLogin: Date } };
			};

			expect(result.user.profile.lastLogin).toBeInstanceOf(Date);
		});

		it("does not convert non-ISO date strings", async () => {
			mockRedis.get.mockResolvedValue(
				JSON.stringify({ text: "2024-01-15" }) // Missing time component
			);

			const fn = async () => ({});
			const cached = cacheable(fn, 60);

			const result = (await cached()) as { text: string };

			expect(result.text).toBe("2024-01-15");
			expect(typeof result.text).toBe("string");
		});

	});

	describe("stale-while-revalidate", () => {
		it("returns stale data and revalidates in background", async () => {
			mockRedis.get.mockResolvedValue(JSON.stringify({ version: 1 }));
			mockRedis.ttl.mockResolvedValue(5); // Low TTL triggers revalidation

			let callCount = 0;
			const fn = mock(async () => {
				callCount++;
				return { version: callCount };
			});

			const cached = cacheable(fn, {
				expireInSec: 60,
				staleWhileRevalidate: true,
				staleTime: 10, // Revalidate when TTL < 10
			});

			const result = await cached();

			// Should return stale data immediately
			expect(result).toEqual({ version: 1 });

			// Wait for background revalidation
			await new Promise((resolve) => setTimeout(resolve, 50));

			// Function should have been called for revalidation
			expect(fn).toHaveBeenCalled();
		});

		it("does not revalidate when TTL is above staleTime", async () => {
			mockRedis.get.mockResolvedValue(JSON.stringify({ version: 1 }));
			mockRedis.ttl.mockResolvedValue(30); // High TTL

			const fn = mock(async () => ({ version: 2 }));

			const cached = cacheable(fn, {
				expireInSec: 60,
				staleWhileRevalidate: true,
				staleTime: 10,
			});

			await cached();

			// Wait a bit
			await new Promise((resolve) => setTimeout(resolve, 50));

			// Function should not be called since TTL > staleTime
			expect(fn).not.toHaveBeenCalled();
		});

		it("prevents duplicate revalidations for same key", async () => {
			mockRedis.get.mockResolvedValue(JSON.stringify({ data: "stale" }));
			mockRedis.ttl.mockResolvedValue(1);

			let resolveRevalidation: () => void;
			const revalidationPromise = new Promise<void>((resolve) => {
				resolveRevalidation = resolve;
			});

			const fn = mock(async () => {
				await revalidationPromise;
				return { data: "fresh" };
			});

			const cached = cacheable(fn, {
				expireInSec: 60,
				staleWhileRevalidate: true,
				staleTime: 10,
			});

			// Make multiple concurrent calls
			await Promise.all([cached(), cached(), cached()]);

			// Resolve the revalidation
			resolveRevalidation!();
			await new Promise((resolve) => setTimeout(resolve, 50));

			// Should only have triggered one revalidation
			expect(fn).toHaveBeenCalledTimes(1);
		});
	});

	describe("edge cases", () => {
		it("handles empty object arguments", async () => {
			const fn = async (opts: Record<string, unknown>) => opts;
			const cached = cacheable(fn, 60);

			await cached({});

			expect(mockRedis.get).toHaveBeenCalled();
		});

		it("handles deeply nested objects", async () => {
			const fn = async (data: unknown) => data;
			const cached = cacheable(fn, 60);

			await cached({
				level1: {
					level2: {
						level3: {
							value: "deep",
						},
					},
				},
			});

			expect(mockRedis.get).toHaveBeenCalled();
		});

		it("handles functions in arguments (stringifies them)", async () => {
			const fn = async (_callback: () => void) => ({ received: true });
			const cached = cacheable(fn, 60);

			await cached(() => console.log("test"));

			expect(mockRedis.get).toHaveBeenCalled();
		});

		it("handles very long cache values", async () => {
			const largeData = { items: Array(1000).fill({ id: 1, name: "test" }) };
			const fn = async () => largeData;
			const cached = cacheable(fn, 60);

			await cached();

			expect(mockRedis.setex).toHaveBeenCalledWith(
				expect.any(String),
				60,
				expect.any(String)
			);
		});

		it("preserves function return type", async () => {
			interface User {
				id: number;
				name: string;
			}

			const getUser = async (id: number): Promise<User> => ({
				id,
				name: "Test User",
			});

			const cached = cacheable(getUser, 60);

			const result = await cached(1);

			// TypeScript should infer result as User
			expect(result.id).toBe(1);
			expect(result.name).toBe("Test User");
		});
	});

	describe("concurrent access", () => {
		it("handles multiple concurrent calls for different keys", async () => {
			const fn = mock(async (id: number) => ({ id }));
			const cached = cacheable(fn, 60);

			const results = await Promise.all([cached(1), cached(2), cached(3)]);

			expect(results).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
			expect(fn).toHaveBeenCalledTimes(3);
		});

		it("handles rapid sequential calls", async () => {
			mockRedis.get.mockResolvedValue(JSON.stringify({ count: 1 }));

			const fn = async () => ({ count: 1 });
			const cached = cacheable(fn, 60);

			for (let i = 0; i < 10; i++) {
				await cached();
			}

			// All calls should hit cache after first
			expect(mockRedis.get).toHaveBeenCalledTimes(10);
		});
	});

	// NOTE: These tests involve the circuit breaker pattern.
	// The module has state: redisAvailable (bool) and lastRedisCheck (timestamp).
	// After ANY Redis error, redisAvailable = false for 30 seconds.
	// Tests must be ordered carefully since state persists across tests.
	describe("Redis unavailability handling", () => {
		// These tests don't trigger circuit breaker - run first
		it("does not write to cache when result is null", async () => {
			const fn = mock(async () => null);
			const cached = cacheable(fn, 60);

			await cached();

			expect(mockRedis.setex).not.toHaveBeenCalled();
		});

		it("does not write to cache when result is undefined", async () => {
			const fn = mock(async () => undefined);
			const cached = cacheable(fn, 60);

			await cached();

			expect(mockRedis.setex).not.toHaveBeenCalled();
		});

		// This tests error handling AND triggers circuit breaker
		// All error paths (get failure, JSON parse failure, setex failure) set redisAvailable = false
		// We test ONE path here; the others use the same mechanism
		it("catches errors and falls back to function (triggers circuit breaker)", async () => {
			// This tests the outer catch block (lines 123-127)
			// Could be: redis.get throws, JSON.parse throws, or any other error
			mockRedis.get.mockRejectedValue(new Error("Connection refused"));

			const fn = mock(async () => ({ fallback: true }));
			const cached = cacheable(fn, 60);

			const result = await cached();

			expect(result).toEqual({ fallback: true });
			expect(fn).toHaveBeenCalled();
			// After this: redisAvailable = false (circuit breaker active)
		});

		// After circuit breaker is triggered, all subsequent calls skip Redis
		it("skips Redis entirely when circuit breaker is active", async () => {
			// Circuit breaker was triggered by previous test
			mockRedis.get.mockClear();
			mockRedis.get.mockResolvedValue(JSON.stringify({ cached: true }));

			const fn = mock(async () => ({ direct: true }));
			const cached = cacheable(fn, 60);

			const result = await cached();

			// shouldSkipRedis() returns true, so fn is called directly
			expect(result).toEqual({ direct: true });
			expect(mockRedis.get).not.toHaveBeenCalled();
			expect(fn).toHaveBeenCalled();
		});

		// Verify circuit breaker persists across different cached functions
		it("circuit breaker affects all cached functions", async () => {
			mockRedis.get.mockClear();

			const fn1 = mock(async () => ({ fn: 1 }));
			const fn2 = mock(async () => ({ fn: 2 }));
			const cached1 = cacheable(fn1, 60);
			const cached2 = cacheable(fn2, 60);

			const [result1, result2] = await Promise.all([cached1(), cached2()]);

			expect(result1).toEqual({ fn: 1 });
			expect(result2).toEqual({ fn: 2 });
			// Neither should have attempted Redis
			expect(mockRedis.get).not.toHaveBeenCalled();
		});
	});
});
