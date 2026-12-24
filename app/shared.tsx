import { useRouter } from 'expo-router';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import Download from 'lucide-react-native/icons/download';
import Trash2 from 'lucide-react-native/icons/trash-2';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { showAlert } from '@/components/AppAlert';
import { Button, Group, IconButton, Row, ScreenHeader, SectionTitle, TextField } from '@/components/ui';
import type { SharedDeck, SharedDeckList } from '@/core/server/api';
import { useCollection } from '@/state/CollectionContext';
import { useServer } from '@/state/ServerContext';
import { FONTS } from '@/theme/tokens';

function formatSize(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.ceil(bytes / 1000)} KB`;
  if (bytes < 1_000_000_000) return `${Math.round(bytes / 1_000_000)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}

function JoinForm() {
  const { theme } = useCollection();
  const { join, signIn } = useServer();
  const [hasKey, setHasKey] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await (hasKey ? signIn(code) : join(code, name));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <View style={styles.form}>
      <Text style={[styles.text, { color: theme.textSecondary }]}>
        {hasKey
          ? 'Your personal key is in Settings on the device where you joined.'
          : 'Download decks that others share, and keep your study records for them on all your devices. Your other decks never leave this device.'}
      </Text>
      <TextField
        accessibilityLabel={hasKey ? 'Personal key' : 'Invite code'}
        placeholder={hasKey ? 'Personal key' : 'Invite code'}
        autoCapitalize="none"
        autoCorrect={false}
        value={code}
        onChangeText={setCode}
      />
      {!hasKey && (
        <TextField
          accessibilityLabel="Name"
          placeholder="Name shown next to decks you share"
          maxLength={40}
          value={name}
          onChangeText={setName}
        />
      )}
      {error !== '' && (
        <Text accessibilityRole="alert" style={[styles.text, { color: theme.againRed }]}>
          {error}
        </Text>
      )}
      <Button
        label={hasKey ? 'Sign in' : 'Join'}
        disabled={busy || !code.trim() || (!hasKey && !name.trim())}
        onPress={() => void submit()}
      />
      <Button
        kind="secondary"
        label={hasKey ? 'I have an invite code' : 'I already have a personal key'}
        onPress={() => {
          setHasKey(!hasKey);
          setCode('');
          setError('');
        }}
      />
    </View>
  );
}

function DeckList() {
  const { theme } = useCollection();
  const { server, linkedDecks, transfer, download } = useServer();
  const [list, setList] = useState<SharedDeckList | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setList(await server!.listDecks());
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }, [server]);

  // An upload from the deck list may finish while this screen is open.
  const idle = transfer === null;
  useEffect(() => {
    if (idle) void (async () => load())();
  }, [load, idle]);

  const confirmDelete = (deck: SharedDeck) =>
    showAlert(
      'Delete this shared deck?',
      `"${deck.name}" and everyone's study records for it are deleted from the server right away. Copies that people downloaded stay on their devices.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await server!.deleteDeck(deck.id);
            } catch (err) {
              showAlert('Delete failed', (err as Error).message);
            }
            await load();
          },
        },
      ]
    );

  const describe = (deck: SharedDeck) =>
    [`${deck.cards} ${deck.cards === 1 ? 'card' : 'cards'}`, formatSize(deck.bytes), deck.ownerName].filter(Boolean).join(', ');

  return (
    <ScrollView
      contentContainerStyle={styles.body}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={theme.accent}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
        />
      }
    >
      {typeof transfer?.deckId === 'number' && (
        <Text accessibilityLiveRegion="polite" style={[styles.text, styles.notice, { color: theme.accent }]}>
          {transfer.label}
        </Text>
      )}
      {error !== '' && (
        <View style={styles.form}>
          <Text accessibilityRole="alert" style={[styles.text, { color: theme.againRed }]}>
            {error}
          </Text>
          <Button kind="secondary" label="Try again" onPress={() => void load()} />
        </View>
      )}
      {!list && !error && <ActivityIndicator size="small" color={theme.accent} style={styles.notice} />}
      {list?.decks.length === 0 && (
        <Text style={[styles.text, styles.notice, { color: theme.textSecondary }]}>
          Nothing is shared yet. To share a deck, open its options on the Decks tab and choose Share with everyone.
        </Text>
      )}
      {list && list.decks.length > 0 && (
        <>
          <SectionTitle>Decks</SectionTitle>
          <Group>
            {list.decks.map((deck, i) => {
              const linked = linkedDecks[deck.id];
              return (
                <Row key={deck.id} first={i === 0} label={deck.name} hint={describe(deck)}>
                  {transfer?.deckId === deck.id ? (
                    <Text accessibilityLiveRegion="polite" style={[styles.status, { color: theme.accent }]}>
                      {transfer.label}
                    </Text>
                  ) : linked?.version === deck.version ? (
                    <Text style={[styles.status, { color: theme.textMuted }]}>On this device</Text>
                  ) : linked ? (
                    <Button kind="secondary" label="Update" onPress={() => void download(deck)} />
                  ) : (
                    <IconButton
                      icon={Download}
                      color={theme.accent}
                      label={`Download ${deck.name}`}
                      onPress={() => void download(deck)}
                    />
                  )}
                  {deck.canDelete && (
                    <IconButton
                      icon={Trash2}
                      color={theme.textMuted}
                      label={`Delete ${deck.name} from the server`}
                      onPress={() => confirmDelete(deck)}
                    />
                  )}
                </Row>
              );
            })}
          </Group>
        </>
      )}
      {list && (
        <Text style={[styles.text, styles.notice, { color: theme.textMuted }]}>
          {formatSize(list.usedBytes)} of {formatSize(list.maxBytes)} used
        </Text>
      )}
    </ScrollView>
  );
}

export default function SharedDecksScreen() {
  const router = useRouter();
  const { theme } = useCollection();
  const { account } = useServer();

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]}>
      <View style={styles.back}>
        <IconButton
          icon={ChevronLeft}
          label="Back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        />
      </View>
      <ScreenHeader title="Shared decks" />
      {account ? <DeckList /> : <JoinForm />}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  back: { flexDirection: 'row', paddingHorizontal: 8, paddingTop: 4 },
  body: { paddingHorizontal: 16, paddingBottom: 40 },
  form: { paddingHorizontal: 16, paddingTop: 8, gap: 12 },
  text: { fontFamily: FONTS.sans, fontSize: 15, lineHeight: 22 },
  notice: { marginTop: 14, paddingHorizontal: 4 },
  status: { fontFamily: FONTS.sansMedium, fontSize: 14 },
});
