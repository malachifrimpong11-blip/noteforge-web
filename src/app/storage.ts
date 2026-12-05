import { createStorage } from '../storage';

/** App-wide storage instance backed by the real IndexedDB database. */
export const storage = createStorage();
