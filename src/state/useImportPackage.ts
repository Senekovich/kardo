import { showAlert } from '@/components/AppAlert';
import type { ApkgImportResult } from '@/core/apkg/codec';
import { useCollection } from '@/state/CollectionContext';

export function showImportResult(results: ApkgImportResult[]) {
  const total = (key: 'notesImported' | 'notesUpdated' | 'cardsImported' | 'mediaFilesImported') =>
    results.reduce((n, res) => n + res[key], 0);
  showAlert(
    'Import finished',
    `${total('notesImported')} new notes, ${total('notesUpdated')} updated, ${total('cardsImported')} cards and ${total('mediaFilesImported')} media files.`
  );
}

export function useImportPackage() {
  const { importApkgFromPicker } = useCollection();

  return async () => {
    const res = await importApkgFromPicker(false);
    if (res) showImportResult([res]);
  };
}
