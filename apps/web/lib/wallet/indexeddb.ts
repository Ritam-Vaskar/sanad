import type { WalletVault } from '@/types'

export interface StoredKeystoreRecord {
  id: 'primary'
  did: string
  address: string
  vault: WalletVault
  createdAt: string
}

export interface StoredEncryptedCredential {
  id: string
  iv: string
  ciphertext: string
  addedAt: string
}

const DB_NAME = 'sanad-wallet-db'
const DB_VERSION = 1
const KEYSTORE_STORE = 'keystore'
const CREDENTIALS_STORE = 'credentials'

function getIndexedDb(customFactory?: IDBFactory): IDBFactory {
  const factory = customFactory ?? globalThis.indexedDB
  if (!factory) {
    throw new Error('IndexedDB is unavailable in this environment.')
  }
  return factory
}

function openWalletDb(factory?: IDBFactory): Promise<IDBDatabase> {
  const idb = getIndexedDb(factory)
  return new Promise((resolve, reject) => {
    const request = idb.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(KEYSTORE_STORE)) {
        db.createObjectStore(KEYSTORE_STORE, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(CREDENTIALS_STORE)) {
        db.createObjectStore(CREDENTIALS_STORE, { keyPath: 'id' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Failed to open wallet IndexedDB.'))
  })
}

async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
  factory?: IDBFactory,
): Promise<T> {
  const db = await openWalletDb(factory)
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeName, mode)
      const store = tx.objectStore(storeName)
      const req = fn(store)
      let result: T | undefined
      let requestSucceeded = false
      req.onsuccess = () => {
        result = req.result
        requestSucceeded = true
      }
      req.onerror = () => reject(req.error ?? new Error(`IndexedDB operation failed on ${storeName}.`))
      tx.onabort = () => reject(tx.error ?? new Error(`IndexedDB transaction aborted on ${storeName}.`))
      tx.oncomplete = () => {
        if (requestSucceeded) {
          resolve(result as T)
        } else {
          reject(new Error(`IndexedDB transaction completed without a result on ${storeName}.`))
        }
      }
    })
  } finally {
    db.close()
  }
}

export async function saveKeystoreRecord(record: StoredKeystoreRecord, factory?: IDBFactory): Promise<void> {
  await withStore(KEYSTORE_STORE, 'readwrite', (store) => store.put(record), factory)
}

export async function loadKeystoreRecord(factory?: IDBFactory): Promise<StoredKeystoreRecord | null> {
  const result = await withStore<StoredKeystoreRecord | undefined>(
    KEYSTORE_STORE,
    'readonly',
    (store) => store.get('primary'),
    factory,
  )
  return result ?? null
}

export async function saveEncryptedCredential(
  record: StoredEncryptedCredential,
  factory?: IDBFactory,
): Promise<void> {
  await withStore(CREDENTIALS_STORE, 'readwrite', (store) => store.put(record), factory)
}

export async function loadEncryptedCredential(
  id: string,
  factory?: IDBFactory,
): Promise<StoredEncryptedCredential | null> {
  const result = await withStore<StoredEncryptedCredential | undefined>(
    CREDENTIALS_STORE,
    'readonly',
    (store) => store.get(id),
    factory,
  )
  return result ?? null
}

export async function listEncryptedCredentials(factory?: IDBFactory): Promise<StoredEncryptedCredential[]> {
  return withStore<StoredEncryptedCredential[]>(
    CREDENTIALS_STORE,
    'readonly',
    (store) => store.getAll(),
    factory,
  )
}

export async function clearWalletDb(factory?: IDBFactory): Promise<void> {
  const idb = getIndexedDb(factory)
  await new Promise<void>((resolve, reject) => {
    const req = idb.deleteDatabase(DB_NAME)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error ?? new Error('Failed to clear wallet IndexedDB.'))
    req.onblocked = () => reject(new Error('Wallet IndexedDB is still in use and could not be cleared.'))
  })
}
