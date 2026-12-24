import { useRouter } from 'expo-router';
import { showAlert } from '@/components/AppAlert';
import { useCollection } from '@/state/CollectionContext';

export function useCollectionActions() {
  const router = useRouter();
  const { importApkgFromPicker, isSyncLoggedIn, triggerSync } = useCollection();

  const importPackage = async () => {
    const res = await importApkgFromPicker(false);
    if (!res) return;
    showAlert(
      'Import finished',
      `${res.notesImported} new notes, ${res.notesUpdated} updated, ${res.cardsImported} cards and ${res.mediaFilesImported} media files.`
    );
  };

  const sync = async (direction?: 'upload' | 'download'): Promise<void> => {
    if (!isSyncLoggedIn) {
      router.push('/(tabs)/settings');
      return;
    }
    const res = await triggerSync(direction);
    if (res?.status === 'conflict') {
      showAlert('Choose which collection to keep', res.reason, [
        { text: 'Download from server', onPress: () => void sync('download') },
        { text: 'Upload this device', onPress: () => void sync('upload') },
        { text: 'Cancel', style: 'cancel' },
      ]);
    } else if (res?.status === 'success') {
      const summary = {
        no_changes: 'Everything was already up to date.',
        incremental: 'Your cards and reviews are up to date on both sides.',
        full_upload: 'The server now has the collection from this device.',
        full_download: 'This device now has the collection from the server.',
      }[res.mode];
      const mediaNote = res.mediaError ? `\n\nSome media could not be synced: ${res.mediaError}` : '';
      showAlert('Sync complete', summary + mediaNote);
    }
  };

  return { importPackage, sync };
}
