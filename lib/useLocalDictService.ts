
/*
  This service is used to fetch dictionary entries from the local database.
  - DownloadUpdateLocalDictFromRemote - download the dictionary from blob storage (Supabase) url and loads the local database
  - resets the local dict with updated entries
  - fetch dictionary entries for the current article
*/

import { gunzipSync } from "fflate";
import * as database from "./localDatabase";
import { envConfig } from "./api";
import { randomUUID } from "./uuid";

export interface DictLookupMatch {
  lookupText: string;
  /** All matching rows for this word — polyphonic words (行, 重, 得) have multiple entries. */
  entries: database.DictEntry[];
}

export interface DictLookupResult {
  matches: DictLookupMatch[];
  mode: 'exact' | 'greedy' | 'none';
}

export async function fetchDictEntriesByWord(chineseWord: string): Promise<database.DictEntry[]> {
  if (chineseWord === '' || !chineseWord) return [];
  try {
    const dictEntries = await database.getDictEntriesByWord(chineseWord);
    return dictEntries;
  } catch (err) {
    // TODO we can log this or offer the user to report as missing entry
    console.warn(`Dict lookup warning for "${chineseWord}":`, err);
    return [];
  }
}

async function greedyLongestMatchLookup(chineseWord: string): Promise<DictLookupMatch[]> {
  const matches: DictLookupMatch[] = [];
  let start = 0;

  while (start < chineseWord.length) {
    let matched: DictLookupMatch | null = null;

    for (let end = chineseWord.length; end > start; end -= 1) {
      const candidate = chineseWord.slice(start, end);
      const entries = await fetchDictEntriesByWord(candidate);
      if (entries.length > 0) {
        matched = {
          lookupText: candidate,
          entries,
        };
        break;
      }
    }

    if (!matched) {
      return [];
    }

    matches.push(matched);
    start += matched.lookupText.length;
  }

  return matches.length > 1 ? matches : [];
}

export async function resolveDictLookup(chineseWord: string): Promise<DictLookupResult> {
  const normalizedWord = chineseWord.trim();
  if (!normalizedWord) {
    return { matches: [], mode: 'none' };
  }

  const exactEntries = await fetchDictEntriesByWord(normalizedWord);
  if (exactEntries.length > 0) {
    return {
      matches: [
        {
          lookupText: normalizedWord,
          entries: exactEntries,
        },
      ],
      mode: 'exact',
    };
  }

  if (normalizedWord.length < 2) {
    return { matches: [], mode: 'none' };
  }

  const greedyMatches = await greedyLongestMatchLookup(normalizedWord);
  if (greedyMatches.length > 0) {
    return { matches: greedyMatches, mode: 'greedy' };
  }

  return { matches: [], mode: 'none' };
}

export async function checkIfLocalDictTableExists(): Promise<boolean> {
  return database.checkIfLcnDictExist();

}

export interface CompactRemoteDictEntry {
  t: string; // traditional
  s: string; // simplified
  p: string; // pinyin
  d: string[]; // definitions
}

export type ProgressCallback = (pct: number, loaded?: number, total?: number) => void;

async function bulkInsertDictEntries(
  sqliteDb: Awaited<ReturnType<typeof database.getLocalDatabase>>,
  entries: CompactRemoteDictEntry[],
  onProgress?: ProgressCallback
) {
  const perBatch = 500;
  await sqliteDb.withExclusiveTransactionAsync(async (txn) => {
    for (let i = 0; i < entries.length; i += perBatch) {
      const batch = entries.slice(i, i + perBatch);
      const placeholders = Array(batch.length).fill('(?,?,?,?,?)').join(',');
      const sql = `INSERT INTO lcndict (id, simplified, traditional, pinyin, definitions) VALUES ${placeholders}`;
      const params = batch.flatMap(ent => [
        randomUUID(),
        ent.s,
        ent.t,
        ent.p,
        // map from raw ce-dict compact format
        Array.isArray(ent.d) ? ent.d.join('; ') : String(ent.d ?? '')
      ]);
      await txn.runAsync(sql, params);
      const loaded = i + batch.length;
      onProgress?.(35 + (loaded / entries.length) * 65, loaded, entries.length);
      if (i % 10000 === 0 && i > 0) {
        await new Promise(r => setTimeout(r, 0)); // yield
      }
    }
  });
}

export async function firstLoadLocalDictFromRemote(
  remoteDictUrl: string = envConfig.remoteBaseChineseEnglishDictUrl,
  onProgress?: ProgressCallback
): Promise<{ totalEntries: number, totalInsertedCount: number } | null> {
  try {
    onProgress?.(0, 0, undefined)
    const entries = await downloadLocalDictFromRemoteServer(remoteDictUrl)
    onProgress?.(35, 0, entries.length) // download completed, progress at 35%

    // lcndict assumed to not exist or already dropped if resetting with `resetLocalDict()`
    let sqliteDb = await database.getLocalDatabase()
    const exist = await database.checkIfLcnDictExist()
    if (!exist) {
      await database.ensureLcnDictTableExists(sqliteDb)
    }
    // Re-acquire after potential reconnect during table setup.
    sqliteDb = await database.getLocalDatabase()

    try {
      await bulkInsertDictEntries(sqliteDb, entries, onProgress);
    } catch (insertErr) {
      console.warn('bulk insert failed once, reconnecting and retrying:', insertErr);
      await database.closeLocalDatabase();
      sqliteDb = await database.getLocalDatabase();
      await database.ensureLcnDictTableExists(sqliteDb);
      await bulkInsertDictEntries(sqliteDb, entries, onProgress);
    }
    // creating indexes after bulk inserts for better performance
    await database.createLcnDictIndexes(sqliteDb)

    // get total count of dict entries from DB and compare with entries to ensure correctness
    const totalInsertedCount = await database.getTotalLcnDictEntriesCount()
    console.log(`total entries: ${entries.length}`)
    console.log(`total inserted: ${totalInsertedCount}`)

    onProgress?.(100, entries.length, entries.length)
    return {
      totalEntries: entries.length,
      totalInsertedCount,
    }
  } catch (err) {
    console.error('error during first load of dict from remote: ', err)
    // potentially reset the dict to fix corrupt state?
    return null
  }
}

export async function downloadLocalDictFromRemoteServer(remoteDictUrl: string): Promise<CompactRemoteDictEntry[]> {
  const resp = await fetch(remoteDictUrl)
  if (!resp.ok) {
    throw new Error(`failed to fetch dict: ${resp.status} ${resp.statusText}`)
  }

  try {
    const buff = await resp.arrayBuffer()
    const compressed = new Uint8Array(buff)
    const decomp = gunzipSync(compressed)
    const dictTextContext = new TextDecoder().decode(decomp)
    const parsedEntries: CompactRemoteDictEntry[] = JSON.parse(dictTextContext);
    console.info(`number of parsed entries: ${parsedEntries.length}`)

    return parsedEntries
  } catch (err) {
    const hint = err instanceof SyntaxError ? 'invalid JSON' :
      err instanceof Error && err.message.includes('gzip') ? 'corrupt gzip' : 'parse error';
    throw new Error(`
      Failed to parse dictionary from remote: ${hint}. 
      ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function deleteLocalDict(): Promise<number> {
  try {
    await database.dropLcnDictTable()
    return 1;
  } catch (err) {
    console.warn('Error while deleting local dict table:', err)
    throw err;
  }
}

export async function resetLocalDict() {
  await deleteLocalDict()
  const sqliteDb = await database.getLocalDatabase()
  await database.ensureLcnDictTableExists(sqliteDb)
  return 1;
}

export function reportMissingDictEntries(chineseWord: string, context: string): Promise<never> {
  /* reports words from article that do not appear in the standard cedict entries
    so we can build up an extended dict with additional definitions over time
  */
  return Promise.reject(new Error(`Not implemented: ${chineseWord} (${context})`));
}
