import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import Bold from 'lucide-react-native/icons/bold';
import Brackets from 'lucide-react-native/icons/brackets';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import Code from 'lucide-react-native/icons/code';
import ImageIcon from 'lucide-react-native/icons/image';
import Italic from 'lucide-react-native/icons/italic';
import Sigma from 'lucide-react-native/icons/sigma';
import X from 'lucide-react-native/icons/x';
import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { showAlert } from '@/components/AppAlert';
import { Button, Group, IconButton, OptionSheet, Row, TextField } from '@/components/ui';
import { saveMediaFile } from '@/core/storage/mediaAndBackups';
import { displayName } from '@/core/displayName';
import { useCollection } from '@/state/CollectionContext';
import { FONTS } from '@/theme/tokens';

interface Draft {
  deckId: number;
  noteTypeId: number;
  fields: string[];
  tags: string;
}

export default function NoteEditorModal() {
  const { noteId, deckId: initialDeckParam } = useLocalSearchParams<{ noteId?: string; deckId?: string }>();
  const router = useRouter();
  const { repo, theme, refresh } = useCollection();

  const editingNoteId = noteId ? Number(noteId) : null;
  const noteTypes = repo?.getNoteTypes() ?? [];
  // Cards only visit filtered decks, so a note cannot live in one.
  const decks = (repo?.getDecks() ?? []).filter((d) => d.dyn === 0);

  const [draft, setDraft] = useState<Draft>(() => ({
    deckId: initialDeckParam ? Number(initialDeckParam) : (decks[0]?.id ?? 1),
    noteTypeId: noteTypes[0]?.id ?? 0,
    fields: noteTypes[0]?.flds.map(() => '') ?? [],
    tags: '',
  }));
  const [saved, setSaved] = useState(draft);
  const [picker, setPicker] = useState<'deck' | 'noteType' | null>(null);
  const [activeField, setActiveField] = useState(0);
  const [saving, setSaving] = useState(false);

  const inputs = useRef<(TextInputInstance | null)[]>([]);
  const selection = useRef({ field: -1, start: 0, end: 0 });
  const [caret, setCaret] = useState<{ field: number; start: number; end: number } | null>(null);

  const noteType = noteTypes.find((nt) => nt.id === draft.noteTypeId);

  useEffect(() => {
    if (!repo || !editingNoteId) return;
    void (async () => {
      const note = await repo.getNote(editingNoteId);
      if (!note) return;
      const [card] = await repo.getCardsForNote(editingNoteId);
      const loaded: Draft = {
        deckId: card ? card.odid || card.did : 1,
        noteTypeId: note.mid,
        fields: note.flds,
        tags: note.tags.join(' '),
      };
      setDraft(loaded);
      setSaved(loaded);
    })();
  }, [editingNoteId, repo]);

  useEffect(() => {
    const input = caret && inputs.current[caret.field];
    if (!input) return;
    input.focus();
    // On web the ref is the DOM textarea, which has no setSelection.
    if (Platform.OS === 'web') (input as unknown as HTMLTextAreaElement).setSelectionRange(caret.start, caret.end);
    else input.setSelection(caret.start, caret.end);
  }, [caret]);

  const hasUnsavedChanges =
    draft.fields.some((f, i) => f !== (saved.fields[i] ?? '')) ||
    draft.tags !== saved.tags ||
    (editingNoteId !== null && draft.deckId !== saved.deckId);

  const allowLeaving = usePreventRemove(hasUnsavedChanges, ({ repeat }) => {
    showAlert('変更を破棄しますか？', 'このノートはまだ保存されていません。', [
      { text: '編集を続ける', style: 'cancel' },
      {
        text: '破棄',
        style: 'destructive',
        onPress: () => {
          setSaved(draft);
          repeat();
        },
      },
    ]);
  });

  const leave = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  const setField = (index: number, text: string) =>
    setDraft((prev) => ({ ...prev, fields: prev.fields.map((f, i) => (i === index ? text : f)) }));

  const wrapSelection = (before: string, after: string) => {
    const text = draft.fields[activeField] ?? '';
    if (Platform.OS === 'web') {
      // The browser does not report every selection change, so read it from the textarea.
      const input = inputs.current[activeField] as unknown as HTMLTextAreaElement;
      selection.current = { field: activeField, start: input.selectionStart, end: input.selectionEnd };
    }
    const { field, start, end } =
      selection.current.field === activeField
        ? selection.current
        : { field: activeField, start: text.length, end: text.length };
    setField(field, text.slice(0, start) + before + text.slice(start, end) + after + text.slice(end));
    const next = { field, start: start + before.length, end: end + before.length };
    selection.current = next;
    setCaret(next);
  };

  const insertCloze = () => {
    const used = [...draft.fields.join(' ').matchAll(/\{\{c(\d+)::/gi)].map((m) => Number(m[1]));
    wrapSelection(`{{c${Math.max(0, ...used) + 1}::`, '}}');
  };

  const attachImage = async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85 });
      if (res.canceled) return;
      const asset = res.assets[0];
      let extension: string;
      let bytes: Uint8Array;
      if (Platform.OS === 'web') {
        const blob = await (await fetch(asset.uri)).blob();
        extension = blob.type.split('/')[1]?.split('+')[0] ?? 'jpg';
        bytes = new Uint8Array(await blob.arrayBuffer());
      } else {
        const { File } = await import('expo-file-system');
        extension = asset.uri.split('.').pop() ?? 'jpg';
        bytes = await new File(asset.uri).bytes();
      }
      const filename = `kardo_img_${Date.now()}.${extension}`;
      await saveMediaFile(filename, bytes);
      wrapSelection(`<img src="${filename}">`, '');
    } catch (err) {
      showAlert('画像を追加できませんでした', err instanceof Error ? err.message : String(err));
    }
  };

  const handleSave = async () => {
    if (!repo || !noteType) return;
    if (!draft.fields.some((f) => f.trim())) {
      showAlert('ノートが空です', '1つ以上の項目を入力してください。');
      return;
    }

    setSaving(true);
    try {
      const tags = draft.tags.split(/[\s,]+/).filter(Boolean);
      if (editingNoteId) {
        await repo.updateNote(editingNoteId, {
          fields: draft.fields,
          tags,
          // Setting a deck moves every card of the note, so leave it out unless it was changed.
          deckId: draft.deckId === saved.deckId ? undefined : draft.deckId,
        });
      } else {
        await repo.addNote({ deckId: draft.deckId, noteTypeId: noteType.id, fields: draft.fields, tags });
      }
      await refresh();
      setSaved(draft);
      allowLeaving();
      leave();
    } catch (err) {
      showAlert('ノートを保存できませんでした', err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={styles.safe} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <IconButton icon={X} label="編集を閉じる" onPress={leave} />
          <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>
            {editingNoteId ? 'ノートを編集' : '新しいノート'}
          </Text>
          <Button label={saving ? '保存中' : '保存'} disabled={saving} onPress={() => void handleSave()} />
        </View>

        <View style={[styles.toolbar, { borderColor: theme.borderStrong }]}>
          <IconButton icon={Bold} label="太字" onPress={() => wrapSelection('<b>', '</b>')} />
          <IconButton icon={Italic} label="斜体" onPress={() => wrapSelection('<i>', '</i>')} />
          <IconButton icon={Code} label="コード" onPress={() => wrapSelection('<code>', '</code>')} />
          <IconButton icon={Sigma} label="数式" onPress={() => wrapSelection('\\(', '\\)')} />
          <IconButton icon={ImageIcon} label="画像を追加" onPress={() => void attachImage()} />
          {noteType?.type === 1 && (
            <IconButton icon={Brackets} label="選択部分を穴埋めにする" color={theme.accent} onPress={insertCloze} />
          )}
        </View>

        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <Group>
            <Row first label="デッキ" onPress={() => setPicker('deck')}>
              <Text numberOfLines={1} style={[styles.pickerValue, { color: theme.textSecondary }]}>
                {displayName(decks.find((d) => d.id === draft.deckId)?.name ?? '')}
              </Text>
              <ChevronDown size={16} color={theme.textMuted} />
            </Row>
            <Row label="ノートタイプ" onPress={editingNoteId ? undefined : () => setPicker('noteType')}>
              <Text numberOfLines={1} style={[styles.pickerValue, { color: theme.textSecondary }]}>
                {displayName(noteType?.name ?? '')}
              </Text>
              {!editingNoteId && <ChevronDown size={16} color={theme.textMuted} />}
            </Row>
          </Group>

          {noteType?.flds.map((fld, idx) => (
            <View key={fld.name} style={styles.field}>
              <Text style={[styles.label, { color: theme.textSecondary }]}>{displayName(fld.name)}</Text>
              <TextField
                ref={(node) => {
                  inputs.current[idx] = node;
                }}
                multiline
                accessibilityLabel={displayName(fld.name)}
                value={draft.fields[idx] ?? ''}
                onFocus={() => setActiveField(idx)}
                onChangeText={(text) => setField(idx, text)}
                onSelectionChange={(e) => {
                  selection.current = { field: idx, ...e.nativeEvent.selection };
                }}
                placeholder={
                  noteType.type === 1 && idx === 0 ? '単語を選んで、上のかっこのボタンを押すと隠せます' : undefined
                }
                style={styles.fieldInput}
              />
            </View>
          ))}

          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.textSecondary }]}>タグ</Text>
            <TextField
              accessibilityLabel="タグ"
              value={draft.tags}
              onChangeText={(tags) => setDraft((prev) => ({ ...prev, tags }))}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="スペースで区切って入力"
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <OptionSheet
        visible={picker === 'deck'}
        title="デッキ"
        options={decks.map((d) => ({ id: d.id, label: displayName(d.name) }))}
        selected={draft.deckId}
        onSelect={(deckId) => setDraft((prev) => ({ ...prev, deckId }))}
        onClose={() => setPicker(null)}
      />
      <OptionSheet
        visible={picker === 'noteType'}
        title="ノートタイプ"
        options={noteTypes.map((nt) => ({ id: nt.id, label: displayName(nt.name) }))}
        selected={draft.noteTypeId}
        onSelect={(noteTypeId) => {
          const next = noteTypes.find((nt) => nt.id === noteTypeId);
          if (!next) return;
          setActiveField(0);
          setDraft((prev) => ({ ...prev, noteTypeId, fields: next.flds.map((_, i) => prev.fields[i] ?? '') }));
        }}
        onClose={() => setPicker(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 8, paddingRight: 16, minHeight: 64 },
  title: { flex: 1, fontFamily: FONTS.serifJapanese, fontSize: 24 },
  toolbar: {
    flexDirection: 'row',
    paddingHorizontal: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  body: { padding: 16, paddingBottom: 44 },
  pickerValue: { flexShrink: 1, maxWidth: '64%', fontFamily: FONTS.sansMedium, fontSize: 15 },
  field: { marginTop: 20 },
  label: { fontFamily: FONTS.sansSemi, fontSize: 14, marginBottom: 7, marginLeft: 4 },
  fieldInput: { minHeight: 104, lineHeight: 24, textAlignVertical: 'top' },
});
