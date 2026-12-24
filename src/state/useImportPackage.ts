import { showAlert } from '@/components/AppAlert';
import { useCollection } from '@/state/CollectionContext';

export function useImportPackage() {
  const { importApkgFromPicker } = useCollection();

  return async () => {
    const res = await importApkgFromPicker(false);
    if (!res) return;
    showAlert(
      'Import finished',
      `${res.notesImported} new notes, ${res.notesUpdated} updated, ${res.cardsImported} cards and ${res.mediaFilesImported} media files.`
    );
  };
}
