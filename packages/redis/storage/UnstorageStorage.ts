import { Effect, Layer } from "effect"
import type { Storage } from "unstorage"
import { CacheStorage } from "./CacheStorage.js"
import { CacheConnectionError } from "./errors.js"

/**
 * Wrap an unstorage operation in Effect with proper error handling
 */
const wrapUnstorageOp = <T>(
	operation: string,
	fn: () => Promise<T>
): Effect.Effect<T, CacheConnectionError> =>
	Effect.tryPromise({
		try: fn,
		catch: (error) =>
			CacheConnectionError.make({
				operation,
				cause: error,
			}),
	})

/**
 * Key prefix for emulated Set storage
 * Sets are stored as JSON arrays under this prefix
 */
const SET_PREFIX = "__set:"

/**
 * Key prefix for TTL metadata
 * Stores expiration timestamps for drivers that don't support native TTL
 */
const TTL_PREFIX = "__ttl:"

interface SetData {
	members: string[]
}

interface TtlData {
	expiresAt: number
}

/**
 * Create an unstorage-backed CacheStorage layer
 *
 * Emulates Redis Set operations using JSON arrays since unstorage
 * only provides key-value storage.
 *
 * @param storage - unstorage Storage instance
 * @param options - Configuration options
 * @param options.nativeTtl - Whether the driver supports native TTL (default: false)
 */
export const makeUnstorageLayer = (
	storage: Storage,
	options: { nativeTtl?: boolean } = {}
) => {
	const { nativeTtl = false } = options

	/**
	 * Check if a key has expired (for drivers without native TTL)
	 */
	const isExpired = async (key: string): Promise<boolean> => {
		if (nativeTtl) return false

		const ttlData = await storage.getItem<TtlData>(`${TTL_PREFIX}${key}`)
		if (!ttlData?.expiresAt) return false

		return Date.now() > ttlData.expiresAt
	}

	/**
	 * Clean up expired key (for drivers without native TTL)
	 */
	const cleanupIfExpired = async (key: string): Promise<boolean> => {
		if (await isExpired(key)) {
			await storage.removeItem(key)
			await storage.removeItem(`${TTL_PREFIX}${key}`)
			return true
		}
		return false
	}

	/**
	 * Get Set data, returning empty set if not exists
	 */
	const getSetData = async (key: string): Promise<SetData> => {
		const setKey = `${SET_PREFIX}${key}`
		const data = await storage.getItem<SetData>(setKey)
		return data ?? { members: [] }
	}

	/**
	 * Save Set data
	 */
	const saveSetData = async (key: string, data: SetData): Promise<void> => {
		const setKey = `${SET_PREFIX}${key}`
		if (data.members.length === 0) {
			await storage.removeItem(setKey)
		} else {
			await storage.setItem(setKey, data)
		}
	}

	return Layer.succeed(CacheStorage, {
		get: (key) =>
			wrapUnstorageOp("get", async () => {
				if (await cleanupIfExpired(key)) {
					return null
				}
				const value = await storage.getItem<string>(key)
				return value ?? null
			}),

		set: (key, value, ttlSeconds) =>
			wrapUnstorageOp("set", async () => {
				if (nativeTtl && ttlSeconds !== undefined) {
					// Use native TTL if driver supports it
					await storage.setItem(key, value, { ttl: ttlSeconds })
				} else {
					await storage.setItem(key, value)

					// Store TTL metadata for manual expiration
					if (ttlSeconds !== undefined) {
						const ttlData: TtlData = {
							expiresAt: Date.now() + ttlSeconds * 1000,
						}
						await storage.setItem(`${TTL_PREFIX}${key}`, ttlData)
					}
				}
			}),

		del: (...keys) =>
			wrapUnstorageOp("del", async () => {
				await Promise.all(
					keys.flatMap((key) => [
						storage.removeItem(key),
						storage.removeItem(`${TTL_PREFIX}${key}`),
						storage.removeItem(`${SET_PREFIX}${key}`),
					])
				)
			}),

		ttl: (key) =>
			wrapUnstorageOp("ttl", async () => {
				// Check if key exists first
				const value = await storage.getItem(key)
				if (value === null) return -2 // Key doesn't exist

				if (nativeTtl) {
					// For native TTL drivers, we can't reliably get remaining TTL
					// Return -1 (no TTL info available)
					return -1
				}

				const ttlData = await storage.getItem<TtlData>(`${TTL_PREFIX}${key}`)
				if (!ttlData?.expiresAt) return -1 // No TTL set

				const remaining = Math.ceil((ttlData.expiresAt - Date.now()) / 1000)
				return remaining > 0 ? remaining : -2 // Expired = doesn't exist
			}),

		// Emulated Set operations using JSON arrays

		sadd: (key, ...members) =>
			wrapUnstorageOp("sadd", async () => {
				if (members.length === 0) return

				const data = await getSetData(key)
				const existingSet = new Set(data.members)

				for (const member of members) {
					existingSet.add(member)
				}

				await saveSetData(key, { members: Array.from(existingSet) })
			}),

		srem: (key, ...members) =>
			wrapUnstorageOp("srem", async () => {
				if (members.length === 0) return

				const data = await getSetData(key)
				const existingSet = new Set(data.members)

				for (const member of members) {
					existingSet.delete(member)
				}

				await saveSetData(key, { members: Array.from(existingSet) })
			}),

		smembers: (key) =>
			wrapUnstorageOp("smembers", async () => {
				const data = await getSetData(key)
				return data.members
			}),

		sunion: (...keys) =>
			wrapUnstorageOp("sunion", async () => {
				if (keys.length === 0) return []

				const allMembers = new Set<string>()

				for (const key of keys) {
					const data = await getSetData(key)
					for (const member of data.members) {
						allMembers.add(member)
					}
				}

				return Array.from(allMembers)
			}),

		scard: (key) =>
			wrapUnstorageOp("scard", async () => {
				const data = await getSetData(key)
				return data.members.length
			}),

		keys: (pattern) =>
			wrapUnstorageOp("keys", async () => {
				// Get all keys from storage
				const allKeys = await storage.getKeys()

				// Convert glob pattern to regex
				const regexPattern = pattern
					.replace(/[.+^${}()|[\]\\]/g, "\\$&") // Escape special chars
					.replace(/\*/g, ".*") // * -> .*
					.replace(/\?/g, ".") // ? -> .
				const regex = new RegExp(`^${regexPattern}$`)

				// Filter and exclude internal prefixes
				return allKeys.filter((key) => {
					// Skip internal keys
					if (key.startsWith(SET_PREFIX) || key.startsWith(TTL_PREFIX)) {
						return false
					}
					return regex.test(key)
				})
			}),
	})
}

/**
 * Create an unstorage layer from a storage instance
 * Convenience export for simple usage
 */
export { makeUnstorageLayer as UnstorageLayer }
