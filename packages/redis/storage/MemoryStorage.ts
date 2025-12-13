import { Effect, Layer } from "effect"
import { CacheStorage } from "./CacheStorage.js"

interface CacheEntry {
	value: string
	expiresAt?: number
}

/**
 * In-memory CacheStorage implementation for testing
 *
 * Features:
 * - TTL support with lazy expiration checking
 * - Set operations (sadd, srem, smembers, sunion, scard)
 * - Pattern matching for keys()
 */
export const MemoryStorageLayer = Layer.sync(CacheStorage, () => {
	const store = new Map<string, CacheEntry>()
	const sets = new Map<string, Set<string>>()

	const isExpired = (entry: CacheEntry): boolean => {
		if (entry.expiresAt === undefined) return false
		return Date.now() > entry.expiresAt
	}

	const cleanupExpired = (key: string): void => {
		const entry = store.get(key)
		if (entry && isExpired(entry)) {
			store.delete(key)
		}
	}

	return CacheStorage.of({
		get: (key) =>
			Effect.sync(() => {
				cleanupExpired(key)
				const entry = store.get(key)
				return entry ? entry.value : null
			}),

		set: (key, value, ttlSeconds) =>
			Effect.sync(() => {
				const entry: CacheEntry = { value }
				if (ttlSeconds !== undefined) {
					entry.expiresAt = Date.now() + ttlSeconds * 1000
				}
				store.set(key, entry)
			}),

		del: (...keys) =>
			Effect.sync(() => {
				for (const key of keys) {
					store.delete(key)
					sets.delete(key)
				}
			}),

		ttl: (key) =>
			Effect.sync(() => {
				cleanupExpired(key)
				const entry = store.get(key)
				if (!entry) return -2 // Key doesn't exist
				if (entry.expiresAt === undefined) return -1 // No TTL
				const remaining = Math.ceil((entry.expiresAt - Date.now()) / 1000)
				return remaining > 0 ? remaining : -2
			}),

		sadd: (key, ...members) =>
			Effect.sync(() => {
				let set = sets.get(key)
				if (!set) {
					set = new Set()
					sets.set(key, set)
				}
				for (const member of members) {
					set.add(member)
				}
			}),

		srem: (key, ...members) =>
			Effect.sync(() => {
				const set = sets.get(key)
				if (set) {
					for (const member of members) {
						set.delete(member)
					}
				}
			}),

		smembers: (key) =>
			Effect.sync(() => {
				const set = sets.get(key)
				return set ? Array.from(set) : []
			}),

		sunion: (...keys) =>
			Effect.sync(() => {
				const result = new Set<string>()
				for (const key of keys) {
					const set = sets.get(key)
					if (set) {
						for (const member of set) {
							result.add(member)
						}
					}
				}
				return Array.from(result)
			}),

		scard: (key) =>
			Effect.sync(() => {
				const set = sets.get(key)
				return set ? set.size : 0
			}),

		keys: (pattern) =>
			Effect.sync(() => {
				// Convert glob pattern to regex
				const regexPattern = pattern
					.replace(/[.+^${}()|[\]\\]/g, "\\$&") // Escape special chars
					.replace(/\*/g, ".*") // * -> .*
					.replace(/\?/g, ".") // ? -> .
				const regex = new RegExp(`^${regexPattern}$`)

				const result: string[] = []

				// Check string store
				for (const key of store.keys()) {
					cleanupExpired(key)
					if (store.has(key) && regex.test(key)) {
						result.push(key)
					}
				}

				// Check sets store
				for (const key of sets.keys()) {
					if (regex.test(key) && !result.includes(key)) {
						result.push(key)
					}
				}

				return result
			}),
	})
})

/**
 * Create a fresh in-memory storage for each test
 */
export const makeMemoryStorageLayer = () => MemoryStorageLayer
