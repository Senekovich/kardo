import { useRouter } from 'expo-router';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import Download from 'lucide-react-native/icons/download';
import Trash2 from 'lucide-react-native/icons/trash-2';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { showAlert } from '@/components/AppAlert';
import { RefreshScrollView } from '@/components/RefreshScrollView';
import {
  Button,
  Group,
  IconButton,
  Row,
  ScreenHeader,
  SectionTitle,
  SelectMark,
  TextButton,
  TextField,
} from '@/components/ui';
import type { SharedDeck, SharedDeckList } from '@/core/server/api';
import { useCollection } from '@/state/CollectionContext';
import { useServer } from '@/state/ServerContext';
import { FONTS } from '@/theme/tokens';

function formatSize(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.ceil(bytes / 1000)} KB`;
  if (bytes < 1_000_000_000) return `${Math.round(bytes / 1_000_000)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}

const PERSONAL_KEY_LENGTH = 24;

function JoinForm() {
  const { theme } = useCollection();
  const { join, signIn } = useServer();
  const [hasKey, setHasKey] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    if (hasKey && code.replace(/[^a-z0-9]/gi, '').length !== PERSONAL_KEY_LENGTH) {
      setError(
        'これは個人キーではありません。招待コードと管理者コードは、最初に参加するときだけ使えます。参加済みの端末で「設定」を開き、「個人キーを表示」を押してください。'
      );
      return;
    }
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
          ? '参加済みの端末で「設定」を開き、「個人キーを表示」を押してください。招待コードや管理者コードではなく、そのキーをここに入力します。'
          : '参加すると、共有デッキが自動でこの端末に届き、学習記録を自分の端末どうしで同期できます。自分で作ったデッキが勝手に送られることはありません。'}
      </Text>
      <TextField
        accessibilityLabel={hasKey ? '個人キー' : '招待コード'}
        placeholder={hasKey ? '個人キー' : '招待コード'}
        autoCapitalize="none"
        autoCorrect={false}
        value={code}
        onChangeText={setCode}
      />
      {!hasKey && (
        <TextField
          accessibilityLabel="名前"
          placeholder="名前（共有したデッキに表示されます）"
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
        label={hasKey ? 'サインイン' : '参加する'}
        disabled={busy || !code.trim() || (!hasKey && !name.trim())}
        onPress={() => void submit()}
      />
      <Button
        kind="secondary"
        label={hasKey ? '招待コードで参加する' : '別の端末で参加済みの方'}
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
  const { server, linkedDecks, transfer, download, syncNow } = useServer();
  const [list, setList] = useState<SharedDeckList | null>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string[] | null>(null); // null while not selecting

  const load = useCallback(async () => {
    try {
      setList(await server!.listDecks());
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }, [server]);

  const refresh = async () => {
    await load();
    await syncNow();
  };

  // An upload from the deck list may finish while this screen is open.
  const idle = transfer === null;
  useEffect(() => {
    if (idle) void (async () => load())();
  }, [load, idle]);

  const confirmDelete = (ids: string[]) => {
    const [first] = list!.decks.filter((deck) => ids.includes(deck.id));
    showAlert(
      ids.length === 1 ? 'この共有デッキを削除しますか？' : `${ids.length}個の共有デッキを削除しますか？`,
      `${ids.length === 1 ? `「${first.name}」` : '選んだデッキ'}と全員の学習記録を、サーバーからすぐに削除します。ダウンロード済みの人には、次の同期のときに端末からも削除するか確認が出ます。`,
      [
        { text: 'キャンセル', style: 'cancel' },
        {
          text: '削除',
          style: 'destructive',
          onPress: async () => {
            try {
              for (const id of ids) await server!.deleteDeck(id);
            } catch (err) {
              showAlert('削除できませんでした', (err as Error).message);
            }
            setSelected(null);
            await refresh();
          },
        },
      ]
    );
  };

  const deletable = list?.decks.filter((deck) => deck.canDelete).map((deck) => deck.id) ?? [];

  const toggle = (id: string) =>
    setSelected((prev) => (prev!.includes(id) ? prev!.filter((other) => other !== id) : [...prev!, id]));

  const describe = (deck: SharedDeck) =>
    [`${deck.cards}枚`, formatSize(deck.bytes), deck.ownerName].filter(Boolean).join('、');

  return (
    <RefreshScrollView contentContainerStyle={styles.body} onRefresh={refresh}>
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
          <Button kind="secondary" label="もう一度試す" onPress={() => void load()} />
        </View>
      )}
      {!list && !error && <ActivityIndicator size="small" color={theme.accent} style={styles.notice} />}
      {list?.decks.length === 0 && (
        <Text style={[styles.text, styles.notice, { color: theme.textSecondary }]}>
          共有デッキはまだありません。共有するには、「デッキ」タブでデッキの「…」を押して「みんなに共有」を選びます。
        </Text>
      )}
      {list && list.decks.length > 0 && (
        <>
          <View style={styles.listHeader}>
            <View style={styles.listTitle}>
              <SectionTitle>{selected ? `${selected.length}個を選択中` : 'デッキ'}</SectionTitle>
            </View>
            {selected && <TextButton label="すべて選択" onPress={() => setSelected(deletable)} />}
            {deletable.length > 1 && (
              <TextButton label={selected ? 'キャンセル' : '選択'} onPress={() => setSelected(selected ? null : [])} />
            )}
          </View>
          <Group>
            {list.decks.map((deck, i) => {
              const linked = linkedDecks[deck.id];
              if (selected) {
                return (
                  <Row
                    key={deck.id}
                    first={i === 0}
                    label={deck.name}
                    hint={describe(deck)}
                    selected={selected.includes(deck.id)}
                    onPress={deck.canDelete ? () => toggle(deck.id) : undefined}
                  >
                    {deck.canDelete && <SelectMark selected={selected.includes(deck.id)} />}
                  </Row>
                );
              }
              return (
                <Row key={deck.id} first={i === 0} label={deck.name} hint={describe(deck)}>
                  {transfer?.deckId === deck.id ? (
                    <Text accessibilityLiveRegion="polite" style={[styles.status, { color: theme.accent }]}>
                      {transfer.label}
                    </Text>
                  ) : linked?.version === deck.version && !linked.removed ? (
                    <Text style={[styles.status, { color: theme.textMuted }]}>この端末にあります</Text>
                  ) : linked && !linked.removed ? (
                    <Button kind="secondary" label="更新" onPress={() => void download(deck)} />
                  ) : (
                    <IconButton
                      icon={Download}
                      color={theme.accent}
                      label={`${deck.name}をダウンロード`}
                      onPress={() => void download(deck)}
                    />
                  )}
                  {deck.canDelete && (
                    <IconButton
                      icon={Trash2}
                      color={theme.textMuted}
                      label={`${deck.name}をサーバーから削除`}
                      onPress={() => confirmDelete([deck.id])}
                    />
                  )}
                </Row>
              );
            })}
          </Group>
          {selected && (
            <View style={styles.bulkDelete}>
              <Button
                kind="danger"
                icon={Trash2}
                label={`${selected.length}個を削除`}
                disabled={selected.length === 0}
                onPress={() => confirmDelete(selected)}
              />
            </View>
          )}
        </>
      )}
      {list && (
        <Text style={[styles.text, styles.notice, { color: theme.textMuted }]}>
          使用量 {formatSize(list.usedBytes)} / {formatSize(list.maxBytes)}
        </Text>
      )}
    </RefreshScrollView>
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
          label="戻る"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        />
      </View>
      <ScreenHeader title="共有デッキ" />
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
  listHeader: { flexDirection: 'row', alignItems: 'flex-end' },
  listTitle: { flex: 1 },
  bulkDelete: { marginTop: 14 },
  notice: { marginTop: 14, paddingHorizontal: 4 },
  status: { fontFamily: FONTS.sansMedium, fontSize: 14 },
});
