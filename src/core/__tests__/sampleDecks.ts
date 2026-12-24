import type { AnkiRepository } from '../database/repository';
import { DEFAULT_BASIC_MODEL_ID, DEFAULT_CLOZE_MODEL_ID, DEFAULT_TYPE_MODEL_ID } from '../database/schema';

export async function seedSampleDecks(repo: AnkiRepository): Promise<void> {
  const medDeck = await repo.ensureDeck(
    'Starter::Medicine & Physiology',
    'Cloze deletions, clinical vignettes, and FSRS-6 scheduling demo'
  );
  const jpDeck = await repo.ensureDeck(
    'Starter::Japanese Core',
    'Furigana ruby rendering, type-in-answer, and kanji whiteboard practice'
  );
  const mathDeck = await repo.ensureDeck(
    'Starter::Physics & Math',
    'LaTeX / KaTeX equations and conceptual proofs'
  );

  await repo.addNote({
    deckId: medDeck.id,
    noteTypeId: DEFAULT_CLOZE_MODEL_ID,
    fields: [
      'In the {{c1::Frank-Starling}} mechanism, increased ventricular {{c2::end-diastolic volume (preload)}} stretches myocardial fibers and increases {{c3::stroke volume}}.',
      'Operates on the ascending limb of the length-tension curve; fails in decompensated systolic heart failure.',
    ],
    tags: ['cardiology', 'high-yield'],
  });

  await repo.addNote({
    deckId: medDeck.id,
    noteTypeId: DEFAULT_CLOZE_MODEL_ID,
    fields: [
      'Loop diuretics (e.g., furosemide) inhibit the {{c1::Na⁺-K⁺-2Cl⁻ cotransporter (NKCC2)}} in the {{c2::thick ascending limb}} of the loop of Henle.',
      'Mnemonic: "Loops Lose Calcium" — abolishes lumen-positive potential needed for paracellular Ca²⁺ & Mg²⁺ reabsorption.',
    ],
    tags: ['pharmacology', 'renal'],
  });

  await repo.addNote({
    deckId: medDeck.id,
    noteTypeId: DEFAULT_BASIC_MODEL_ID,
    fields: [
      '<b>Which cranial nerve exits the brainstem dorsally?</b><br><span style="font-size:15px;opacity:0.7">Clinical hint: patients tilt their head away from the affected side.</span>',
      '<b>CN IV — Trochlear nerve</b><br>Innervates the superior oblique muscle (intorts, depresses in adduction). Longest intracranial course.',
    ],
    tags: ['neuroanatomy'],
  });

  await repo.addNote({
    deckId: jpDeck.id,
    noteTypeId: DEFAULT_BASIC_MODEL_ID,
    fields: [
      '<div style="font-size:38px;margin-bottom:8px">記憶[きおく]</div><div style="font-size:15px;opacity:0.65">Try drawing the kanji with the Whiteboard button above!</div>',
      '<b>Memory; recollection</b><br><span style="opacity:0.8">きおく (kioku)</span><br><br>例: 記憶[きおく]を辿[たど]る — to trace one\'s memory',
    ],
    tags: ['japanese', 'n3'],
  });

  await repo.addNote({
    deckId: jpDeck.id,
    noteTypeId: DEFAULT_TYPE_MODEL_ID,
    fields: ['Type the reading for <b>継続</b> (continuation):', 'けいぞく'],
    tags: ['japanese', 'typing'],
  });

  await repo.addNote({
    deckId: mathDeck.id,
    noteTypeId: DEFAULT_BASIC_MODEL_ID,
    fields: [
      'State the <b>FSRS Power Forgetting Curve</b> relating Retrievability \\(R\\), elapsed time \\(t\\), and Stability \\(S\\).',
      '\\[R(t, S) = \\left(1 + \\text{factor} \\cdot \\frac{t}{S}\\right)^{-w_{20}}\\]<br>When \\(t = S\\), retrievability equals exactly <b>90%</b>.',
    ],
    tags: ['math', 'fsrs'],
  });
}
