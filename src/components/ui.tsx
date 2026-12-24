import type { LucideIcon } from 'lucide-react-native';
import Check from 'lucide-react-native/icons/check';
import Minus from 'lucide-react-native/icons/minus';
import Plus from 'lucide-react-native/icons/plus';
import X from 'lucide-react-native/icons/x';
import React, { useEffect, useState } from 'react';
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCollection } from '@/state/CollectionContext';
import { FONTS } from '@/theme/tokens';

export function ScreenHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  const { theme } = useCollection();
  return (
    <View style={styles.header}>
      <Text accessibilityRole="header" style={[styles.headerTitle, title === 'Kardo' && styles.brand, { color: theme.text }]}>
        {title}
      </Text>
      {children}
    </View>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  const { theme } = useCollection();
  return (
    <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.textSecondary }]}>
      {children}
    </Text>
  );
}

export function Group({ children }: { children: React.ReactNode }) {
  const { theme } = useCollection();
  return <View style={[styles.group, { backgroundColor: theme.surface, borderColor: theme.border }]}>{children}</View>;
}

interface RowProps {
  label: string;
  hint?: string;
  first?: boolean;
  selected?: boolean;
  onPress?: () => void;
  children?: React.ReactNode;
}

export function Row({ label, hint, first, selected, onPress, children }: RowProps) {
  const { theme } = useCollection();
  const rowStyle = [
    styles.row,
    !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.borderStrong },
  ];
  const content = (
    <>
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, { color: theme.text }]}>{label}</Text>
        {hint && <Text style={[styles.rowHint, { color: theme.textMuted }]}>{hint}</Text>}
      </View>
      {children}
    </>
  );
  // A disabled Pressable would also announce the controls inside the row as disabled.
  if (!onPress) return <View style={rowStyle}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [rowStyle, selected && { backgroundColor: theme.accentSoft }, pressed && { backgroundColor: theme.surfaceMuted }]}
    >
      {content}
    </Pressable>
  );
}

export function SelectMark({ selected }: { selected: boolean }) {
  const { theme } = useCollection();
  return (
    <View
      style={[
        styles.selectMark,
        { borderColor: selected ? theme.accent : theme.textMuted },
        selected && { backgroundColor: theme.accent },
      ]}
    >
      {selected && <Check size={14} color={theme.accentText} strokeWidth={3} />}
    </View>
  );
}

export function TextButton({ label, onPress }: { label: string; onPress: () => void }) {
  const { theme } = useCollection();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.textButton, pressed && { opacity: 0.6 }]}
    >
      <Text style={[styles.textButtonLabel, { color: theme.accent }]}>{label}</Text>
    </Pressable>
  );
}

interface IconButtonProps {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  selected?: boolean;
  color?: string;
}

export function IconButton({ icon: Icon, label, onPress, selected, color }: IconButtonProps) {
  const { theme } = useCollection();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconButton,
        (pressed || selected) && { backgroundColor: selected ? theme.accentSoft : theme.surfaceMuted },
      ]}
    >
      <Icon size={20} color={selected ? theme.accent : color ?? theme.text} strokeWidth={1.9} />
    </Pressable>
  );
}

interface ButtonProps {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'danger';
  icon?: LucideIcon;
  disabled?: boolean;
  grow?: boolean;
}

export function Button({ label, onPress, kind = 'primary', icon: Icon, disabled, grow }: ButtonProps) {
  const { theme } = useCollection();
  const background = { primary: theme.accent, secondary: theme.surfaceMuted, danger: theme.againRedSoft }[kind];
  const color = { primary: theme.accentText, secondary: theme.text, danger: theme.againRed }[kind];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        grow && { flex: 1 },
        { backgroundColor: background, opacity: disabled ? 0.5 : pressed ? 0.82 : 1 },
      ]}
    >
      {Icon && <Icon size={17} color={color} />}
      <Text style={[styles.buttonText, { color }]}>{label}</Text>
    </Pressable>
  );
}

interface ChipProps {
  label: string;
  selected: boolean;
  onPress: () => void;
}

export function Chip({ label, selected, onPress }: ChipProps) {
  const { theme } = useCollection();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: selected ? theme.accentSoft : pressed ? theme.surfaceMuted : theme.surface,
          borderColor: selected ? theme.accent : theme.border,
        },
      ]}
    >
      <Text style={[styles.chipText, { color: selected ? theme.accent : theme.textSecondary }]}>{label}</Text>
    </Pressable>
  );
}

export function TextField({ style, onFocus, onBlur, ...props }: React.ComponentProps<typeof TextInput>) {
  const { theme } = useCollection();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      placeholderTextColor={theme.textMuted}
      selectionColor={theme.accent}
      {...props}
      onFocus={(e) => {
        setFocused(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        onBlur?.(e);
      }}
      style={[
        styles.field,
        {
          color: theme.text,
          backgroundColor: theme.surface,
          borderColor: focused ? theme.accent : theme.borderStrong,
          outlineColor: theme.accent,
        },
        style,
      ]}
    />
  );
}

interface ToggleProps {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
}

export function Toggle({ label, value, onChange }: ToggleProps) {
  const { theme } = useCollection();
  const webThumb = Platform.OS === 'web' ? { activeThumbColor: '#FFFFFF' } : null;
  return (
    <Switch
      accessibilityLabel={label}
      value={value}
      onValueChange={onChange}
      trackColor={{ true: theme.accent, false: theme.borderStrong }}
      thumbColor="#FFFFFF"
      {...webThumb}
    />
  );
}

interface StepperProps {
  label: string;
  value: string;
  onStep: (direction: 1 | -1) => void;
}

export function Stepper({ label, value, onStep }: StepperProps) {
  const { theme } = useCollection();
  return (
    <View style={styles.stepper}>
      <IconButton icon={Minus} label={`${label}を減らす`} onPress={() => onStep(-1)} />
      <Text style={[styles.stepperValue, { color: theme.text }]}>{value}</Text>
      <IconButton icon={Plus} label={`${label}を増やす`} onPress={() => onStep(1)} />
    </View>
  );
}

interface SheetProps {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

export function Sheet({ visible, title, onClose, children }: SheetProps) {
  const { theme } = useCollection();
  const insets = useSafeAreaInsets();
  const [offset] = useState(() => new Animated.Value(1));

  useEffect(() => {
    if (!visible) return;
    offset.setValue(1);
    Animated.timing(offset, {
      toValue: 0,
      duration: 240,
      easing: Easing.out(Easing.exp),
      useNativeDriver: true,
    }).start();
  }, [visible, offset]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.sheetRoot}>
        <Pressable accessibilityLabel="閉じる" style={styles.backdrop} onPress={onClose} />
        <Animated.View
          style={[
            styles.sheet,
            {
              backgroundColor: theme.surfaceElevated,
              paddingBottom: Math.max(insets.bottom, 16),
              transform: [{ translateY: offset.interpolate({ inputRange: [0, 1], outputRange: [0, 260] }) }],
            },
          ]}
        >
          <View style={styles.sheetHeader}>
            <Text accessibilityRole="header" numberOfLines={1} style={[styles.sheetTitle, { color: theme.text }]}>
              {title}
            </Text>
            <IconButton icon={X} label="閉じる" onPress={onClose} />
          </View>
          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

interface PageModalProps {
  visible: boolean;
  title: string;
  subtitle: string;
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export function PageModal({ visible, title, subtitle, onClose, footer, children }: PageModalProps) {
  const { theme } = useCollection();
  const insets = useSafeAreaInsets();
  // An iOS page sheet already sits below the status bar; on web the modal fills the screen.
  const paddingTop = Platform.OS === 'web' ? insets.top + 10 : 14;
  const paddingBottom = Math.max(insets.bottom, 16);
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[styles.page, { backgroundColor: theme.bg, paddingTop }]}>
        <View style={styles.sheetHeader}>
          <View style={styles.rowText}>
            <Text accessibilityRole="header" style={[styles.pageTitle, { color: theme.text }]}>
              {title}
            </Text>
            <Text numberOfLines={2} style={[styles.rowHint, { color: theme.textMuted }]}>
              {subtitle}
            </Text>
          </View>
          <IconButton icon={X} label="閉じる" onPress={onClose} />
        </View>
        <ScrollView contentContainerStyle={styles.pageBody} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
        {footer && (
          <View style={[styles.pageFooter, { borderTopColor: theme.borderStrong, paddingBottom }]}>{footer}</View>
        )}
      </View>
    </Modal>
  );
}

interface SheetActionProps {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  danger?: boolean;
}

export function SheetAction({ icon: Icon, label, onPress, danger }: SheetActionProps) {
  const { theme } = useCollection();
  const color = danger ? theme.againRed : theme.text;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.sheetItem, pressed && { backgroundColor: theme.surfaceMuted }]}
    >
      <Icon size={20} color={danger ? color : theme.textSecondary} strokeWidth={1.8} />
      <Text style={[styles.sheetItemText, { color }]}>{label}</Text>
    </Pressable>
  );
}

interface OptionSheetProps<T> {
  visible: boolean;
  title: string;
  options: { id: T; label: string }[];
  selected: T;
  onSelect: (id: T) => void;
  onClose: () => void;
}

export function OptionSheet<T extends string | number>({
  visible,
  title,
  options,
  selected,
  onSelect,
  onClose,
}: OptionSheetProps<T>) {
  const { theme } = useCollection();
  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      {options.map((option) => {
        const active = option.id === selected;
        return (
          <Pressable
            key={option.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: active }}
            onPress={() => {
              onSelect(option.id);
              onClose();
            }}
            style={({ pressed }) => [styles.sheetItem, pressed && { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.sheetItemText, { flex: 1, color: active ? theme.accent : theme.text }]}>
              {option.label}
            </Text>
            {active && <Check size={20} color={theme.accent} />}
          </Pressable>
        );
      })}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    paddingLeft: 20,
    paddingRight: 12,
    paddingTop: 6,
  },
  headerTitle: { flex: 1, fontFamily: FONTS.serifJapanese, fontSize: 30, lineHeight: 46 },
  brand: { fontFamily: FONTS.serif, fontSize: 38, letterSpacing: -0.5 },
  sectionTitle: {
    fontFamily: FONTS.sansSemi,
    fontSize: 14,
    marginTop: 28,
    marginBottom: 10,
    marginHorizontal: 4,
  },
  selectMark: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  textButtonLabel: { fontFamily: FONTS.sansSemi, fontSize: 15 },
  group: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  rowText: { flex: 1 },
  rowLabel: { fontFamily: FONTS.sansMedium, fontSize: 15 },
  rowHint: { fontFamily: FONTS.sans, fontSize: 13, lineHeight: 18, marginTop: 2 },
  iconButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 18,
    borderRadius: 14,
  },
  buttonText: { fontFamily: FONTS.sansSemi, fontSize: 15 },
  chip: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 18, borderWidth: 1 },
  chipText: { fontFamily: FONTS.sansSemi, fontSize: 13 },
  // Safari on iPhone zooms the page when a focused field is smaller than 16px.
  field: {
    minHeight: 46,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    fontFamily: FONTS.sans,
    fontSize: 16,
  },
  stepper: { flexDirection: 'row', alignItems: 'center', marginRight: -10 },
  stepperValue: {
    minWidth: 48,
    textAlign: 'center',
    fontFamily: FONTS.sansSemi,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  page: { flex: 1 },
  pageTitle: { fontFamily: FONTS.serifJapanese, fontSize: 26, lineHeight: 38 },
  pageBody: { paddingHorizontal: 16, paddingBottom: 40 },
  pageFooter: { paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  sheetRoot: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(12, 12, 14, 0.48)' },
  sheet: { maxHeight: '86%', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 8 },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 22,
    paddingRight: 10,
    paddingBottom: 4,
  },
  sheetTitle: { flex: 1, fontFamily: FONTS.sansBold, fontSize: 18 },
  sheetItem: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 52, paddingHorizontal: 22, paddingVertical: 10 },
  sheetItemText: { flexShrink: 1, fontFamily: FONTS.sansMedium, fontSize: 16 },
});
