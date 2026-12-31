import { readProgress, type Progress } from './exercise.ts';
import type { CatalogItem } from './scenarios.ts';

const format = 'production-handbook:progress:1';
export const maxBackupSize = 512 * 1024;
type Read = (key:string) => string | null;

export function exportProgress(catalog:CatalogItem[], read:Read) {
  const lessons = catalog.flatMap(item => {
    const progress = readProgress(item,read('scenario:' + item.id));
    return progress.answers.length ? [{id:item.id,...progress}] : [];
  });
  const last = read('last');
  return JSON.stringify({format,lessons,last:lessons.some(row => row.id === last) ? last : null},null,2);
}

// Validate the entire file before the caller can write any local records.
export function importProgress(text:string, catalog:CatalogItem[], read:Read) {
  if (text.length > maxBackupSize) throw new Error('size');
  const data = JSON.parse(text);
  if (data?.format !== format || !Array.isArray(data.lessons) || data.lessons.length > catalog.length)
    throw new Error('format');
  const byId = new Map(catalog.map(item => [item.id,item]));
  const changes = new Map<string,Progress>();
  const seen = new Set<string>();
  for (const row of data.lessons) {
    const item = byId.get(row?.id);
    if (!item || seen.has(item.id) || Object.keys(row).some(k => !['id','answers','index','stepCount','choice'].includes(k)))
      throw new Error('lesson');
    seen.add(item.id);
    const progress = readProgress(item,JSON.stringify(row));
    if (!progress.answers.length || progress.choice !== row.choice || progress.stepCount !== row.stepCount)
      throw new Error('progress');
    const current = readProgress(item,read('scenario:' + item.id));
    if (progress.answers.length > current.answers.length) {
      // A graduate can already have a quiz answer from a shorter version of this lesson.
      changes.set(item.id,current.choice === undefined ? progress : {...progress,choice:current.choice});
    }
    else if (progress.answers.length === current.answers.length && current.choice === undefined &&
      progress.choice !== undefined && current.index === progress.index) changes.set(item.id,{...current,choice:progress.choice});
  }
  if (data.last !== null && !seen.has(data.last)) throw new Error('last');
  return {changes,last:changes.has(data.last) ? String(data.last) : null};
}
