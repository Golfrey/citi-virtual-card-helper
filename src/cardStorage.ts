import type { SafeVirtualCard } from '@/citiVanApi';

const DB_NAME = 'citi-virtual-card-helper';
const DB_VERSION = 1;
const CARD_STORE = 'virtual-cards';
const META_STORE = 'metadata';
const CARD_CACHE_KEY = 'all-cards';

export type CachedVirtualCards = {
  cards: SafeVirtualCard[];
  pagesFetched: number;
  savedAt: number;
};

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;

      if (!database.objectStoreNames.contains(CARD_STORE)) {
        database.createObjectStore(CARD_STORE);
      }

      if (!database.objectStoreNames.contains(META_STORE)) {
        database.createObjectStore(META_STORE);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Unable to open IndexedDB'));
  });
}

async function runStoreOperation<T>(
  storeName: string,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
) {
  const database = await openDatabase();

  return new Promise<T>((resolve, reject) => {
    const transaction = database.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    const request = operation(store);

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB operation failed'));
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => {
      database.close();
      reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    };
  });
}

export async function getCachedVirtualCards() {
  const cached = await runStoreOperation<CachedVirtualCards | undefined>(
    CARD_STORE,
    'readonly',
    (store) => store.get(CARD_CACHE_KEY),
  );

  return cached ?? null;
}

export async function saveCachedVirtualCards(cache: CachedVirtualCards) {
  await runStoreOperation<IDBValidKey>(CARD_STORE, 'readwrite', (store) =>
    store.put(cache, CARD_CACHE_KEY),
  );
}

export async function clearCachedVirtualCards() {
  await runStoreOperation<undefined>(CARD_STORE, 'readwrite', (store) =>
    store.delete(CARD_CACHE_KEY),
  );
}
