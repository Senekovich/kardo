import { showAlert } from '@/components/AppAlert';
import type { ApkgImportResult } from '@/core/apkg/codec';
import { useCollection } from '@/state/CollectionContext';

export function showImportResult(results: ApkgImportResult[]) {
  const total = (key: 'notesImported' | 'notesUpdated' | 'cardsImported' | 'mediaFilesImported') =>
    results.reduce((n, res) => n + res[key], 0);
  showAlert(
    '読み込みが完了しました',
    `新しいノート${total('notesImported')}件、更新${total('notesUpdated')}件、カード${total('cardsImported')}枚、画像・音声${total('mediaFilesImported')}個`
  );
}

export function useImportPackage() {
  const { importApkgFromPicker } = useCollection();

  return async () => {
    const res = await importApkgFromPicker(false);
    if (res) showImportResult([res]);
  };
}
