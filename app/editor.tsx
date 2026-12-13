import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Bold, Code, Image as ImageIcon, Italic, Sigma, X } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { saveMediaFile } from '@/core/storage/mediaAndBackups';
import { useCollection } from '@/state/CollectionContext';
import { FONTS } from '@/theme/tokens';

export default function NoteEditorModal() {
  const { noteId, deckId: initialDeckParam } = useLocalSearchParams<{
    noteId?: string;
    deckId?: string;
  }>();
  const router = useRouter();
  const { repo, theme, refresh } = useCollection();

  const editingNoteId = noteId ? Number(noteId) : null;
  const noteTypes = repo?.getNoteTypes() ?? [];
  const decks = repo?.getDecks() ?? [];

  const [selectedDeckId, setSelectedDeckId] = useState<number>(
    initialDeckParam ? Number(initialDeckParam) : decks[0]?.id ?? 1
  );
  const [selectedNoteTypeId, setSelectedNoteTypeId] = useState<number>(noteTypes[0]?.id ?? 0);
  const [fields, setFields] = useState<string[]>(['', '']);
  const [focusedField, setFocusedField] = useState<number | 'tags' | null>(null);
  const [activeFieldIdx, setActiveFieldIdx] = useState(0);
  const [tagsInput, setTagsInput] = useState('');
  const [saving, setSaving] = useState(false);

  const activeNoteType =
    noteTypes.find((nt) => nt.id === selectedNoteTypeId) ?? noteTypes[0];

  useEffect(() => {
    if (!repo) return;
    if (editingNoteId) {
      (async () => {
        const note = await repo.getNote(editingNoteId);
        if (!note) return;
        const cards = await repo.getCardsForNote(editingNoteId);
        setSelectedNoteTypeId(note.mid);
        setSelectedDeckId(cards[0]?.did ?? 1);
        setFields(note.flds);
        setTagsInput(note.tags.join(' '));
      })();
    } else if (activeNoteType && fields.length !== activeNoteType.flds.length) {
      setFields(activeNoteType.flds.map((_, i) => fields[i] ?? ''));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingNoteId, repo]);

  const handleSelectNoteType = (ntId: number) => {
    setSelectedNoteTypeId(ntId);
    const nt = noteTypes.find((n) => n.id === ntId);
    if (nt) {
      setFields((prev) => nt.flds.map((_, idx) => prev[idx] ?? ''));
    }
  };

  const insertSnippet = (before: string, after: string) => {
    setFields((prev) => {
      const next = [...prev];
      const cur = next[activeFieldIdx] ?? '';
      next[activeFieldIdx] = `${cur}${before}${after}`;
      return next;
    });
  };

  const insertCloze = () => {
    const combined = fields.join(' ');
    const matches = Array.from(combined.matchAll(/\{\{c(\d+)::/gi)).map((m) => parseInt(m[1], 10));
    const nextNum = matches.length > 0 ? Math.max(...matches) + 1 : 1;
    insertSnippet(`{{c${nextNum}::`, `}}`);
  };

  const handleAttachImage = async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.85,
      });
      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];
      const ext = asset.uri.split('.').pop()?.split('?')[0] || 'jpg';
      const filename = `kardo_img_${Date.now()}.${ext}`;

      if (Platform.OS !== 'web') {
        const { File } = await import('expo-file-system');
        const bytes = await new File(asset.uri).bytes();
        await saveMediaFile(filename, bytes);
      } else {
        const resp = await fetch(asset.uri);
        await saveMediaFile(filename, new Uint8Array(await resp.arrayBuffer()));
      }

      insertSnippet(`<br><img src="${filename}">`, '');
    } catch {
      Alert.alert('Image Error', 'Could not attach image to media library.');
    }
  };

  const handleSave = async () => {
    if (!repo || !activeNoteType) return;
    if (!fields.some((f) => f.trim().length > 0)) {
      Alert.alert('Empty Note', 'Fill in at least one field before saving.');
      return;
    }

    setSaving(true);
    try {
      const tags = tagsInput
        .split(/[\s,]+/)
        .map((t) => t.trim())
        .filter(Boolean);

      if (editingNoteId) {
        await repo.updateNote(editingNoteId, { fields, tags, deckId: selectedDeckId });
      } else {
        await repo.addNote({
          deckId: selectedDeckId,
          noteTypeId: activeNoteType.id,
          fields,
          tags,
        });
      }
      await refresh();
      router.back();
    } catch (err) {
      Alert.alert('Save Failed', err instanceof Error ? err.message : 'Unable to save note');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Top Modal Header */}
        <View style={[styles.header, { borderBottomColor: theme.border }]}>
          <Pressable accessibilityLabel="Close editor" onPress={() => router.back()} style={[styles.closeBtn, { backgroundColor: theme.surfaceMuted }]}>
            <X size={18} color={theme.text} />
          </Pressable>
          <Text style={[styles.title, { color: theme.text }]}>
            {editingNoteId ? 'Edit Note' : 'New Note'}
          </Text>
          <Pressable
            onPress={() => void handleSave()}
            disabled={saving}
            style={[styles.saveBtn, { backgroundColor: theme.accent }]}
          >
            <Text style={[styles.saveBtnText, { color: theme.accentText }]}>
              {saving ? 'Saving' : 'Save'}
            </Text>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {/* Note Type Picker */}
          {!editingNoteId && (
            <>
              <Text style={[styles.label, { color: theme.textMuted }]}>NOTE TYPE</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                {noteTypes.map((nt) => {
                  const active = nt.id === activeNoteType?.id;
                  return (
                    <Pressable
                      key={nt.id}
                      onPress={() => handleSelectNoteType(nt.id)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: active ? theme.accentSoft : theme.surface,
                          borderColor: active ? theme.accent : theme.border,
                        },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: active ? theme.accent : theme.text }]}>
                        {nt.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </>
          )}

          {/* Deck Picker */}
          <Text style={[styles.label, { color: theme.textMuted }]}>DECK</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            {decks
              .filter((d) => d.dyn === 0)
              .map((d) => {
                const active = d.id === selectedDeckId;
                return (
                  <Pressable
                    key={d.id}
                    onPress={() => setSelectedDeckId(d.id)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? theme.accentSoft : theme.surface,
                        borderColor: active ? theme.accent : theme.border,
                      },
                    ]}
                  >
                    <Text style={[styles.chipText, { color: active ? theme.accent : theme.text }]}>
                      {d.name}
                    </Text>
                  </Pressable>
                );
              })}
          </ScrollView>

          {/* Formatting & Cloze Toolbar */}
          <View style={[styles.toolbar, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Pressable accessibilityLabel="Bold" onPress={() => insertSnippet('<b>', '</b>')} style={styles.tbBtn}>
              <Bold size={16} color={theme.text} />
            </Pressable>
            <Pressable accessibilityLabel="Italic" onPress={() => insertSnippet('<i>', '</i>')} style={styles.tbBtn}>
              <Italic size={16} color={theme.text} />
            </Pressable>
            <Pressable accessibilityLabel="Code" onPress={() => insertSnippet('<code>', '</code>')} style={styles.tbBtn}>
              <Code size={16} color={theme.text} />
            </Pressable>
            <Pressable accessibilityLabel="Math" onPress={() => insertSnippet('\\(', '\\)')} style={styles.tbBtn}>
              <Sigma size={16} color={theme.text} />
            </Pressable>
            <Pressable
              accessibilityLabel="Insert cloze" onPress={insertCloze}
              style={[styles.clozeBtn, { backgroundColor: theme.accentSoft }]}
            >
              <Text style={[styles.clozeBtnText, { color: theme.accent }]}>[...]</Text>
            </Pressable>
            <Pressable accessibilityLabel="Attach image" onPress={() => void handleAttachImage()} style={styles.tbBtn}>
              <ImageIcon size={16} color={theme.text} />
            </Pressable>
          </View>

          {/* Dynamic Note Fields */}
          {activeNoteType?.flds.map((fld, idx) => (
            <View key={fld.name} style={styles.fieldBlock}>
              <Text style={[styles.fieldLabel, { color: focusedField === idx ? theme.accent : theme.textSecondary }]}>{fld.name}</Text>
              <TextInput
                multiline
                value={fields[idx] ?? ''}
                accessibilityLabel={fld.name}
                onFocus={() => { setActiveFieldIdx(idx); setFocusedField(idx); }}
                onBlur={() => setFocusedField(null)}
                onChangeText={(txt) =>
                  setFields((prev) => {
                    const next = [...prev];
                    next[idx] = txt;
                    return next;
                  })
                }
                placeholder={
                  activeNoteType.type === 1 && idx === 0
                    ? 'Use {{c1::answer}} or tap [...] above'
                    : `Enter ${fld.name.toLowerCase()}...`
                }
                placeholderTextColor={theme.textMuted}
                style={[
                  styles.fieldInput,
                  {
                    color: theme.text,
                    backgroundColor: theme.surface,
                    borderColor: focusedField === idx ? theme.accent : theme.border,
                  },
                ]}
              />
            </View>
          ))}

          {/* Tags */}
          <View style={styles.fieldBlock}>
            <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>Tags (space-separated)</Text>
            <TextInput
              value={tagsInput}
              accessibilityLabel="Tags"
              onFocus={() => setFocusedField('tags')}
              onBlur={() => setFocusedField(null)}
              onChangeText={setTagsInput}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="e.g. cardiology high-yield exam1"
              placeholderTextColor={theme.textMuted}
              style={[
                styles.tagsInput,
                { color: theme.text, backgroundColor: theme.surface, borderColor: focusedField === 'tags' ? theme.accent : theme.border },
              ]}
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontFamily: FONTS.serif, fontSize: 28 },
  saveBtn: { paddingHorizontal: 18, paddingVertical: 9, borderRadius: 12 },
  saveBtnText: { fontFamily: FONTS.sansBold, fontSize: 14 },
  body: { padding: 18, paddingBottom: 44 },
  label: { fontFamily: FONTS.sansBold, fontSize: 11, letterSpacing: 0.9, marginBottom: 8, marginTop: 6 },
  chipRow: { gap: 8, marginBottom: 14 },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  chipText: { fontFamily: FONTS.sansSemi, fontSize: 13 },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    flexWrap: 'wrap',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 16,
  },
  tbBtn: { padding: 10 },
  clozeBtn: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 8 },
  clozeBtnText: { fontFamily: FONTS.monoSemi, fontSize: 13 },
  fieldBlock: { marginBottom: 20 },
  fieldLabel: { fontFamily: FONTS.sansSemi, fontSize: 13, marginBottom: 6 },
  fieldInput: {
    minHeight: 112,
    lineHeight: 24,
    borderRadius: 14,
    borderWidth: 1.2,
    padding: 14,
    fontFamily: FONTS.sans,
    fontSize: 16,
    textAlignVertical: 'top',
  },
  tagsInput: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontFamily: FONTS.mono,
    fontSize: 13,
  },
});
