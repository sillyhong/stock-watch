import { IReutersDailyFile, IReutersEntriesByRegion, IReutersFetchedEntriesByRegion, IReutersFetchedEntry } from './types';
import { normalizeReutersTitle } from './reutersStorage';
import type { ExternalRecordInput } from '@/services/taskDataStore';

type Region = keyof IReutersFetchedEntriesByRegion;

function translationKey(region: Region, title: string): string {
  return `${region}:${normalizeReutersTitle(title)}`;
}

export function buildReutersExternalRecords(
  fetchedEntries: IReutersFetchedEntriesByRegion,
  dailyFile: IReutersDailyFile | null,
  translatedEntries: IReutersEntriesByRegion,
): ExternalRecordInput[] {
  const translations = new Map<string, string>();
  for (const entriesByRegion of Object.values(dailyFile?.items ?? {})) {
    for (const region of ['us', 'china', 'iran'] as const) {
      for (const entry of entriesByRegion[region] ?? []) {
        const translatedTitle = entry.zh?.trim();
        if (translatedTitle && translatedTitle !== entry.en.trim()) {
          translations.set(translationKey(region, entry.en), translatedTitle);
        }
      }
    }
  }
  for (const region of ['us', 'china', 'iran'] as const) {
    for (const entry of translatedEntries[region]) {
      const translatedTitle = entry.zh?.trim();
      if (translatedTitle && translatedTitle !== entry.en.trim()) {
        translations.set(translationKey(region, entry.en), translatedTitle);
      }
    }
  }

  const records = new Map<string, ExternalRecordInput>();
  for (const region of ['us', 'china', 'iran'] as const) {
    for (const entry of fetchedEntries[region]) {
      const businessKey = `${region}:${entry.url || `${entry.publishedAt}:${normalizeReutersTitle(entry.title)}`}`;
      records.set(businessKey, {
        provider: 'REUTERS',
        dataType: 'NEWS',
        category: region.toUpperCase(),
        businessKey,
        title: entry.title,
        publishedAt: entry.publishedAt,
        payload: {
          region,
          title: entry.title,
          translatedTitle: translations.get(translationKey(region, entry.title)) ?? null,
          url: entry.url ?? null,
          publishedAt: entry.publishedAt,
          source: entry.publishedAtSource ?? 'direct',
        },
      });
    }
  }
  return [...records.values()];
}
