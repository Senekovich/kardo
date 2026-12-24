/** Built-in names stay English in the collection, because templates and other Anki apps refer to them. */
const BUILT_IN: Record<string, string> = {
  Default: 'デフォルト',
  Basic: '基本',
  'Basic (and reversed card)': '基本（裏表の2枚）',
  'Basic (type in the answer)': '基本（答えを入力）',
  Cloze: '穴埋め',
  Front: '表面',
  Back: '裏面',
  Text: 'テキスト',
  'Back Extra': '裏面の補足',
};

export function displayName(name: string): string {
  return BUILT_IN[name] ?? name.replaceAll('::', ' / ');
}
