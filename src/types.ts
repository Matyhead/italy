export type Accent = "basil" | "tomato" | "lemon" | "sky" | "grape";

export type VocabItem = {
  it: string;
  cs: string;
  example: string;
  hint: string;
};

export type PhraseItem = {
  it: string;
  cs: string;
};

export type QuizItem = {
  prompt: string;
  answer: string;
  options?: string[];
};

export type Lesson = {
  id: string;
  day: number;
  title: string;
  scene: string;
  goal: string;
  minutes: number;
  accent: Accent;
  words: VocabItem[];
  phrases: PhraseItem[];
  quiz: QuizItem[];
};
