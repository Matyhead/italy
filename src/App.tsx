import {
  BookOpen,
  Brain,
  CalendarCheck,
  Check,
  ChevronRight,
  Dumbbell,
  Ear,
  Flame,
  Headphones,
  Home,
  ListChecks,
  Map,
  Play,
  RefreshCcw,
  RotateCcw,
  Sparkles,
  Trophy,
  Volume2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { checkAiVoiceReadiness, getDeviceVoiceName, speakItalian, type SpeakResult, type VoiceReadiness } from "./audio";
import tableImage from "./assets/bella-minuta-table.webp";
import { lessons } from "./data/lessons";
import type { Lesson, PhraseItem, QuizItem, VocabItem } from "./types";

type TabId = "lesson" | "train" | "cards" | "quiz" | "journey";
type PracticeMode = "listen" | "write" | "shadow";

type ProgressState = {
  completedCounts: Record<string, number>;
  completedDates: string[];
  lastActiveDate: string | null;
  streak: number;
  confidence: Record<string, number>;
  totalMinutes: number;
  trainingCount: number;
};

type ListeningItem = {
  id: string;
  it: string;
  cs: string;
  type: "word" | "phrase";
  word?: VocabItem;
};

const STORAGE_KEY = "bella-minuta-progress-v2";
const LEGACY_STORAGE_KEY = "bella-minuta-progress-v1";

const emptyProgress: ProgressState = {
  completedCounts: {},
  completedDates: [],
  lastActiveDate: null,
  streak: 0,
  confidence: {},
  totalMinutes: 0,
  trainingCount: 0,
};

const tabItems: Array<{ id: TabId; label: string; icon: typeof BookOpen }> = [
  { id: "lesson", label: "Lekce", icon: BookOpen },
  { id: "train", label: "Trénink", icon: Dumbbell },
  { id: "cards", label: "Kartičky", icon: Brain },
  { id: "quiz", label: "Test", icon: ListChecks },
  { id: "journey", label: "Cesta", icon: Map },
];

const practiceModes: Array<{ id: PracticeMode; label: string }> = [
  { id: "listen", label: "Poslech" },
  { id: "write", label: "Doplň" },
  { id: "shadow", label: "Nahlas" },
];

function getLocalDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDays(dateKey: string, days: number) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + days);
  return getLocalDate(date);
}

function countSessions(progress: ProgressState) {
  return Object.values(progress.completedCounts).reduce((sum, value) => sum + value, 0);
}

function loadProgress(): ProgressState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return emptyProgress;
    const parsed = JSON.parse(raw) as Partial<ProgressState>;
    return {
      ...emptyProgress,
      ...parsed,
      completedCounts: parsed.completedCounts ?? {},
      completedDates: parsed.completedDates ?? [],
      confidence: parsed.confidence ?? {},
      trainingCount: parsed.trainingCount ?? 0,
    };
  } catch {
    return emptyProgress;
  }
}

function wordKey(lessonId: string, word: VocabItem) {
  return `${lessonId}:${word.it.toLowerCase()}`;
}

function normalizeAnswer(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’'.,!?]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function clampScore(value: number) {
  return Math.max(0, Math.min(3, value));
}

function nextStreak(previousDate: string | null, today: string, currentStreak: number) {
  if (previousDate === today) return currentStreak;
  if (previousDate && addDays(previousDate, 1) === today) return currentStreak + 1;
  return 1;
}

function buildListeningItems(lesson: Lesson): ListeningItem[] {
  return [
    ...lesson.words.map((word) => ({
      id: `word:${word.it}`,
      it: word.it,
      cs: word.cs,
      type: "word" as const,
      word,
    })),
    ...lesson.phrases.map((phrase) => ({
      id: `phrase:${phrase.it}`,
      it: phrase.it,
      cs: phrase.cs,
      type: "phrase" as const,
    })),
  ];
}

function allTranslations() {
  return Array.from(
    new Set(
      lessons.flatMap((lesson) => [
        ...lesson.words.map((word) => word.cs),
        ...lesson.phrases.map((phrase) => phrase.cs),
      ]),
    ),
  );
}

function makeChoices(correct: string, seed: number) {
  const pool = allTranslations().filter((value) => value !== correct);
  const rotated = [...pool.slice(seed % Math.max(pool.length, 1)), ...pool.slice(0, seed % Math.max(pool.length, 1))];
  return [correct, ...rotated.slice(0, 3)].sort((a, b) => a.localeCompare(b, "cs"));
}

function getCloze(phrase: PhraseItem) {
  const cleanWords = phrase.it.replace(/[!?.,]/g, "").split(" ").filter(Boolean);
  const missingIndex = cleanWords.length > 3 ? 1 : 0;
  const answer = cleanWords[missingIndex] ?? phrase.it;
  const display = cleanWords.map((word, index) => (index === missingIndex ? "____" : word)).join(" ");
  return { answer, display };
}

function App() {
  const [progress, setProgress] = useState<ProgressState>(() => loadProgress());
  const [activeLessonId, setActiveLessonId] = useState(() => {
    const loaded = loadProgress();
    return lessons[countSessions(loaded) % lessons.length].id;
  });
  const [activeTab, setActiveTab] = useState<TabId>("lesson");
  const [practiceMode, setPracticeMode] = useState<PracticeMode>("listen");
  const [cardIndex, setCardIndex] = useState(0);
  const [cardFlipped, setCardFlipped] = useState(false);
  const [quizIndex, setQuizIndex] = useState(0);
  const [selectedAnswer, setSelectedAnswer] = useState<string | null>(null);
  const [typedAnswer, setTypedAnswer] = useState("");
  const [quizScore, setQuizScore] = useState(0);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState("Kontroluju, jestli je připravený AI hlas.");
  const [voiceReadiness, setVoiceReadiness] = useState<VoiceReadiness["status"]>("unknown");
  const [deviceVoice, setDeviceVoice] = useState<string | null>(null);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  }, [progress]);

  useEffect(() => {
    getDeviceVoiceName().then(setDeviceVoice).catch(() => setDeviceVoice(null));
    checkAiVoiceReadiness()
      .then((result) => {
        setVoiceReadiness(result.status);
        setVoiceStatus(result.message);
      })
      .catch(() => {
        setVoiceReadiness("unknown");
        setVoiceStatus("AI hlas teď neodpověděl, použiju hlas zařízení.");
      });
  }, []);

  const today = getLocalDate();
  const totalSessions = useMemo(() => countSessions(progress), [progress]);
  const suggestedLesson = lessons[totalSessions % lessons.length];
  const activeLesson = lessons.find((lesson) => lesson.id === activeLessonId) ?? lessons[0];
  const activeLessonIndex = lessons.findIndex((lesson) => lesson.id === activeLesson.id);
  const currentCycle = Math.floor(totalSessions / lessons.length) + 1;
  const cycleProgress = ((totalSessions % lessons.length) / lessons.length) * 100;
  const todayDone = progress.completedDates.includes(today);

  const allWords = useMemo(
    () =>
      lessons.flatMap((lesson) =>
        lesson.words.map((word) => ({
          lesson,
          word,
          key: wordKey(lesson.id, word),
          confidence: progress.confidence[wordKey(lesson.id, word)] ?? 0,
        })),
      ),
    [progress.confidence],
  );

  const reviewWords = allWords
    .filter((item) => item.confidence < 3)
    .sort((a, b) => a.confidence - b.confidence || a.lesson.day - b.lesson.day)
    .slice(0, 6);

  const knownWords = allWords.filter((item) => item.confidence >= 2).length;
  const completedThisLesson = progress.completedCounts[activeLesson.id] ?? 0;
  const quizDone = quizIndex >= activeLesson.quiz.length;
  const activeCard = activeLesson.words[cardIndex];

  async function playItalian(text: string, slow = false) {
    setVoiceBusy(true);
    setVoiceStatus(slow ? "Připravuju pomalý poslech..." : "Připravuju hlas...");
    const result: SpeakResult = await speakItalian(text, { slow });
    setVoiceStatus(result.message);
    setVoiceBusy(false);
  }

  function startDailyLesson() {
    openLesson(suggestedLesson.id, "train");
    setPracticeMode("listen");
    window.setTimeout(() => {
      document.querySelector(".learning-surface")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
    void playItalian(suggestedLesson.phrases[0]?.it ?? suggestedLesson.words[0]?.it ?? "Ciao", true);
  }

  function updateConfidence(lesson: Lesson, word: VocabItem, delta: number) {
    const key = wordKey(lesson.id, word);
    setProgress((current) => ({
      ...current,
      confidence: {
        ...current.confidence,
        [key]: clampScore((current.confidence[key] ?? 0) + delta),
      },
    }));
  }

  function recordTrainingWin(lesson: Lesson, word?: VocabItem) {
    if (word) updateConfidence(lesson, word, 1);
    setProgress((current) => ({
      ...current,
      trainingCount: current.trainingCount + 1,
    }));
  }

  function resetQuiz() {
    setQuizIndex(0);
    setSelectedAnswer(null);
    setTypedAnswer("");
    setQuizScore(0);
  }

  function openLesson(lessonId: string, tab: TabId = "lesson") {
    setActiveLessonId(lessonId);
    setActiveTab(tab);
    setCardIndex(0);
    setCardFlipped(false);
    resetQuiz();
  }

  function markLessonComplete() {
    const nextLesson = lessons[(totalSessions + 1) % lessons.length];
    setProgress((current) => {
      const freshToday = getLocalDate();
      const hasDate = current.completedDates.includes(freshToday);
      const confidence = { ...current.confidence };

      activeLesson.words.forEach((word) => {
        const key = wordKey(activeLesson.id, word);
        confidence[key] = Math.max(confidence[key] ?? 0, 1);
      });

      return {
        ...current,
        completedCounts: {
          ...current.completedCounts,
          [activeLesson.id]: (current.completedCounts[activeLesson.id] ?? 0) + 1,
        },
        completedDates: hasDate ? current.completedDates : [...current.completedDates, freshToday],
        lastActiveDate: freshToday,
        streak: hasDate ? current.streak : nextStreak(current.lastActiveDate, freshToday, current.streak),
        confidence,
        totalMinutes: current.totalMinutes + activeLesson.minutes,
      };
    });
    openLesson(nextLesson.id, "journey");
  }

  function answerQuiz(value: string, item: QuizItem) {
    if (selectedAnswer) return;
    const correct = normalizeAnswer(value) === normalizeAnswer(item.answer);
    setSelectedAnswer(value);
    if (correct) setQuizScore((score) => score + 1);
  }

  function submitTypedAnswer(item: QuizItem) {
    if (!typedAnswer.trim()) return;
    answerQuiz(typedAnswer, item);
  }

  function goToNextQuestion() {
    setQuizIndex((index) => index + 1);
    setSelectedAnswer(null);
    setTypedAnswer("");
  }

  function advanceCard(delta: number) {
    if (!activeCard) return;
    updateConfidence(activeLesson, activeCard, delta);
    setCardFlipped(false);
    setCardIndex((index) => index + 1);
  }

  function resetProgress() {
    const confirmed = window.confirm("Opravdu začít od nuly?");
    if (!confirmed) return;
    setProgress(emptyProgress);
    openLesson(lessons[0].id, "lesson");
  }

  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" type="button" onClick={() => setActiveTab("lesson")} aria-label="Bella Minuta">
          <span className="brand-mark">BM</span>
          <span>
            <strong>Bella Minuta</strong>
            <small>italština na pár minut</small>
          </span>
        </button>

        <div className="topbar-actions">
          <span className="stat-pill">
            <Flame size={18} />
            {progress.streak} dní
          </span>
          <button className="icon-button" type="button" onClick={resetProgress} title="Resetovat pokrok" aria-label="Resetovat pokrok">
            <RefreshCcw size={18} />
          </button>
        </div>
      </header>

      <main className="layout">
        <aside className="side-panel">
          <section className="daily-panel">
            <div className="panel-heading">
              <span className="eyebrow">Dnešní porce</span>
              {todayDone ? (
                <span className="done-chip">
                  <Check size={16} /> splněno
                </span>
              ) : null}
            </div>
            <h2>{activeLesson.title}</h2>
            <p>{activeLesson.goal}</p>
            <div className="mini-meta">
              <span>{activeLesson.minutes} min</span>
              <span>cyklus {currentCycle}</span>
              <span>{activeLesson.scene}</span>
            </div>
            <div className="quick-actions">
              <button className="primary-button" type="button" onClick={startDailyLesson}>
                <Play size={18} />
                Spustit
              </button>
              <button className="secondary-button" type="button" onClick={() => setActiveTab("train")}>
                <Dumbbell size={18} />
                Trénink
              </button>
            </div>
          </section>

          <section className="stats-strip" aria-label="Pokrok">
            <div>
              <strong>{totalSessions}</strong>
              <span>porcí</span>
            </div>
            <div>
              <strong>{knownWords}</strong>
              <span>slov</span>
            </div>
            <div>
              <strong>{progress.trainingCount}</strong>
              <span>drilů</span>
            </div>
          </section>

          <section className="review-panel">
            <div className="panel-heading">
              <span className="eyebrow">Opakování</span>
              <Headphones size={17} />
            </div>
            <div className="review-list">
              {reviewWords.map(({ lesson, word, key, confidence }) => (
                <button key={key} className="review-row" type="button" onClick={() => openLesson(lesson.id, "train")}>
                  <span>
                    <strong>{word.it}</strong>
                    <small>{word.cs}</small>
                  </span>
                  <span className={`confidence score-${confidence}`} aria-label={`Jistota ${confidence} ze 3`} />
                </button>
              ))}
            </div>
          </section>

          <section className="topic-panel">
            <span className="eyebrow">Témata</span>
            <div className="topic-list">
              {lessons.map((lesson) => {
                const count = progress.completedCounts[lesson.id] ?? 0;
                const isActive = lesson.id === activeLesson.id;
                return (
                  <button
                    className={`topic-button ${isActive ? "is-active" : ""}`}
                    key={lesson.id}
                    type="button"
                    onClick={() => openLesson(lesson.id)}
                  >
                    <span>{lesson.day}. {lesson.title}</span>
                    <span>{count ? `${count}x` : <ChevronRight size={16} />}</span>
                  </button>
                );
              })}
            </div>
          </section>
        </aside>

        <section className="workbench">
          <section className="session-intro" data-accent={activeLesson.accent}>
            <div className="session-copy">
              <span className="eyebrow">Den {activeLesson.day} · {activeLesson.minutes} minut</span>
              <h1>{activeLesson.title}</h1>
              <p>{activeLesson.goal}</p>
              <div className="cycle-meter" aria-label={`Postup cyklem ${Math.round(cycleProgress)} procent`}>
                <span style={{ width: `${cycleProgress}%` }} />
              </div>
            </div>
            <div className="session-visual">
              <img src={tableImage} alt="Zápisník na italském kuchyňském stole" />
            </div>
          </section>

          <VoicePanel
            lesson={activeLesson}
            suggestedLesson={suggestedLesson}
            onStart={startDailyLesson}
            onSpeak={playItalian}
            voiceBusy={voiceBusy}
            voiceStatus={voiceStatus}
            voiceReadiness={voiceReadiness}
            deviceVoice={deviceVoice}
          />

          <GuidePanel suggestedLesson={suggestedLesson} totalSessions={totalSessions} />

          <nav className="tabs" aria-label="Učicí režimy">
            {tabItems.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                data-tab={id}
                className={activeTab === id ? "is-active" : ""}
                onClick={() => setActiveTab(id)}
                aria-pressed={activeTab === id}
              >
                <Icon size={18} />
                {label}
              </button>
            ))}
          </nav>

          <section className="learning-surface" data-accent={activeLesson.accent}>
            {activeTab === "lesson" ? (
              <LessonView
                lesson={activeLesson}
                onComplete={markLessonComplete}
                completedCount={completedThisLesson}
                onSpeak={playItalian}
                voiceBusy={voiceBusy}
              />
            ) : null}
            {activeTab === "train" ? (
              <TrainingView
                lesson={activeLesson}
                mode={practiceMode}
                setMode={setPracticeMode}
                onSpeak={playItalian}
                voiceBusy={voiceBusy}
                onTrainingWin={recordTrainingWin}
              />
            ) : null}
            {activeTab === "cards" ? (
              <CardsView
                lesson={activeLesson}
                card={activeCard}
                cardIndex={cardIndex}
                totalCards={activeLesson.words.length}
                flipped={cardFlipped}
                setFlipped={setCardFlipped}
                advanceCard={advanceCard}
                resetCards={() => {
                  setCardIndex(0);
                  setCardFlipped(false);
                }}
                onSpeak={playItalian}
                voiceBusy={voiceBusy}
              />
            ) : null}
            {activeTab === "quiz" ? (
              <QuizView
                lesson={activeLesson}
                quizDone={quizDone}
                quizIndex={quizIndex}
                selectedAnswer={selectedAnswer}
                typedAnswer={typedAnswer}
                quizScore={quizScore}
                setTypedAnswer={setTypedAnswer}
                submitTypedAnswer={submitTypedAnswer}
                answerQuiz={answerQuiz}
                nextQuestion={goToNextQuestion}
                markComplete={markLessonComplete}
              />
            ) : null}
            {activeTab === "journey" ? (
              <JourneyView
                activeLessonId={activeLesson.id}
                activeLessonIndex={activeLessonIndex}
                completedCounts={progress.completedCounts}
                openLesson={openLesson}
              />
            ) : null}
          </section>
        </section>
      </main>
    </div>
  );
}

function VoicePanel({
  lesson,
  suggestedLesson,
  onStart,
  onSpeak,
  voiceBusy,
  voiceStatus,
  voiceReadiness,
  deviceVoice,
}: {
  lesson: Lesson;
  suggestedLesson: Lesson;
  onStart: () => void;
  onSpeak: (text: string, slow?: boolean) => void;
  voiceBusy: boolean;
  voiceStatus: string;
  voiceReadiness: VoiceReadiness["status"];
  deviceVoice: string | null;
}) {
  const sample = lesson.phrases[0]?.it ?? lesson.words[0]?.it ?? "Ciao";

  return (
    <section className="voice-panel" data-accent={lesson.accent} data-status={voiceReadiness}>
      <div className="voice-copy">
        <span className="eyebrow">
          <Sparkles size={15} />
          Výslovnost
        </span>
        <strong>AI hlas pro italštinu</strong>
        <small>{voiceStatus}</small>
        <small className="voice-disclosure">Syntetický hlas, ne nahrávka člověka.</small>
      </div>
      <div className="voice-actions">
        <button className="primary-button voice-start-button" type="button" onClick={onStart} disabled={voiceBusy}>
          <Play size={18} />
          Spustit den {suggestedLesson.day}
        </button>
        <button className="secondary-button" type="button" onClick={() => onSpeak(sample, true)} disabled={voiceBusy}>
          <Ear size={18} />
          Pomalu
        </button>
        <button className="primary-button" type="button" onClick={() => onSpeak(sample)} disabled={voiceBusy}>
          <Volume2 size={18} />
          Ukázka
        </button>
      </div>
      <span className="voice-fallback">{deviceVoice ? `Fallback: ${deviceVoice}` : "Fallback: hlas zařízení"}</span>
    </section>
  );
}

function GuidePanel({
  suggestedLesson,
  totalSessions,
}: {
  suggestedLesson: Lesson;
  totalSessions: number;
}) {
  return (
    <section className="guide-panel">
      <div className="guide-main">
        <span className="eyebrow">Kde začít</span>
        <h2>Dnes začni lekcí {suggestedLesson.day}: {suggestedLesson.title}</h2>
        <p>
          Každý den stačí pár minut: poslech, zopakovat nahlas, krátký trénink a test. Po zapsání porce se příště nabídne další lekce.
        </p>
      </div>
      <div className="guide-steps" aria-label="Postup učení">
        <div>
          <strong>1</strong>
          <span>Poslech</span>
        </div>
        <div>
          <strong>2</strong>
          <span>Nahlas</span>
        </div>
        <div>
          <strong>3</strong>
          <span>Test</span>
        </div>
      </div>
      <p className="guide-note">
        Máš hotovo {totalSessions} porcí. Když má mamka chuť, může stejný den udělat další lekce; aplikace ji nebude brzdit.
      </p>
    </section>
  );
}

function LessonView({
  lesson,
  completedCount,
  onComplete,
  onSpeak,
  voiceBusy,
}: {
  lesson: Lesson;
  completedCount: number;
  onComplete: () => void;
  onSpeak: (text: string, slow?: boolean) => void;
  voiceBusy: boolean;
}) {
  return (
    <div className="lesson-view">
      <div className="surface-heading">
        <div>
          <span className="eyebrow">Slovíčka</span>
          <h2>{lesson.scene}</h2>
        </div>
        <button className="secondary-button" type="button" onClick={() => onSpeak(lesson.phrases[0].it)} disabled={voiceBusy}>
          <Volume2 size={18} />
          Poslech
        </button>
      </div>

      <div className="word-table">
        {lesson.words.map((word) => (
          <div className="word-row" key={word.it}>
            <div className="word-actions">
              <button className="icon-button" type="button" onClick={() => onSpeak(word.it)} disabled={voiceBusy} title="Přehrát" aria-label={`Přehrát ${word.it}`}>
                <Volume2 size={18} />
              </button>
              <button className="icon-button slow-button" type="button" onClick={() => onSpeak(word.it, true)} disabled={voiceBusy} title="Pomalu" aria-label={`Pomalu ${word.it}`}>
                <Ear size={17} />
              </button>
            </div>
            <div>
              <strong>{word.it}</strong>
              <span>{word.hint}</span>
            </div>
            <p>{word.cs}</p>
            <small>{word.example}</small>
          </div>
        ))}
      </div>

      <div className="phrase-block">
        <span className="eyebrow">Věty</span>
        {lesson.phrases.map((phrase) => (
          <button className="phrase-row" key={phrase.it} type="button" onClick={() => onSpeak(phrase.it)} disabled={voiceBusy}>
            <span>{phrase.it}</span>
            <small>{phrase.cs}</small>
            <Volume2 size={17} />
          </button>
        ))}
      </div>

      <div className="finish-row">
        <span>{completedCount ? `Tahle lekce už proběhla ${completedCount}x.` : "První průchod tímhle tématem."}</span>
        <button className="primary-button" type="button" onClick={onComplete}>
          <CalendarCheck size={18} />
          Zapsat porci
        </button>
      </div>
    </div>
  );
}

function TrainingView({
  lesson,
  mode,
  setMode,
  onSpeak,
  voiceBusy,
  onTrainingWin,
}: {
  lesson: Lesson;
  mode: PracticeMode;
  setMode: (mode: PracticeMode) => void;
  onSpeak: (text: string, slow?: boolean) => void;
  voiceBusy: boolean;
  onTrainingWin: (lesson: Lesson, word?: VocabItem) => void;
}) {
  const items = useMemo(() => buildListeningItems(lesson), [lesson]);
  const [listenIndex, setListenIndex] = useState(0);
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [writeIndex, setWriteIndex] = useState(0);
  const [writeAnswer, setWriteAnswer] = useState("");
  const [writeResult, setWriteResult] = useState<"correct" | "wrong" | null>(null);
  const [shadowIndex, setShadowIndex] = useState(0);
  const [shadowDone, setShadowDone] = useState(false);

  useEffect(() => {
    setListenIndex(0);
    setSelectedChoice(null);
    setWriteIndex(0);
    setWriteAnswer("");
    setWriteResult(null);
    setShadowIndex(0);
    setShadowDone(false);
  }, [lesson.id]);

  const listenItem = items[listenIndex % items.length];
  const listenChoices = makeChoices(listenItem.cs, listenIndex + lesson.day);
  const writePhrase = lesson.phrases[writeIndex % lesson.phrases.length];
  const cloze = getCloze(writePhrase);
  const shadowPhrase = lesson.phrases[shadowIndex % lesson.phrases.length];

  function chooseListening(choice: string) {
    if (selectedChoice) return;
    setSelectedChoice(choice);
    if (normalizeAnswer(choice) === normalizeAnswer(listenItem.cs)) {
      onTrainingWin(lesson, listenItem.word);
    }
  }

  function nextListening() {
    setSelectedChoice(null);
    setListenIndex((index) => index + 1);
  }

  function submitWriting() {
    const correct = normalizeAnswer(writeAnswer) === normalizeAnswer(cloze.answer);
    setWriteResult(correct ? "correct" : "wrong");
    if (correct) onTrainingWin(lesson);
  }

  function nextWriting() {
    setWriteAnswer("");
    setWriteResult(null);
    setWriteIndex((index) => index + 1);
  }

  function markShadowDone() {
    setShadowDone(true);
    onTrainingWin(lesson);
  }

  function nextShadow() {
    setShadowDone(false);
    setShadowIndex((index) => index + 1);
  }

  return (
    <div className="training-view">
      <div className="surface-heading">
        <div>
          <span className="eyebrow">Trénink</span>
          <h2>{lesson.title}</h2>
        </div>
      </div>

      <div className="mode-switch" role="tablist" aria-label="Typ tréninku">
        {practiceModes.map((item) => (
          <button
            key={item.id}
            type="button"
            className={mode === item.id ? "is-active" : ""}
            onClick={() => setMode(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {mode === "listen" ? (
        <section className="drill-card">
          <div className="drill-topline">
            <span>{listenItem.type === "word" ? "Rozumím slovu" : "Rozumím větě"}</span>
            <strong>{listenIndex + 1}</strong>
          </div>
          <div className="drill-listen-actions">
            <button className="primary-button" type="button" onClick={() => onSpeak(listenItem.it)} disabled={voiceBusy}>
              <Volume2 size={18} />
              Přehrát
            </button>
            <button className="secondary-button" type="button" onClick={() => onSpeak(listenItem.it, true)} disabled={voiceBusy}>
              <Ear size={18} />
              Pomalu
            </button>
          </div>
          <div className="choice-grid train-choice-grid">
            {listenChoices.map((choice) => {
              const correct = normalizeAnswer(choice) === normalizeAnswer(listenItem.cs);
              const selected = selectedChoice === choice;
              return (
                <button
                  key={choice}
                  type="button"
                  className={`choice-button ${selected ? "is-selected" : ""} ${selectedChoice && correct ? "is-correct" : ""}`}
                  onClick={() => chooseListening(choice)}
                  disabled={Boolean(selectedChoice)}
                >
                  {choice}
                </button>
              );
            })}
          </div>
          {selectedChoice ? (
            <div className={`answer-feedback ${normalizeAnswer(selectedChoice) === normalizeAnswer(listenItem.cs) ? "is-correct" : "is-wrong"}`}>
              <strong>{normalizeAnswer(selectedChoice) === normalizeAnswer(listenItem.cs) ? "Sedí" : "Správně je"}</strong>
              <span>{listenItem.it} · {listenItem.cs}</span>
              <button className="secondary-button" type="button" onClick={nextListening}>
                Další
                <ChevronRight size={18} />
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {mode === "write" ? (
        <section className="drill-card">
          <div className="drill-topline">
            <span>Doplň italské slovo</span>
            <strong>{writeIndex + 1}</strong>
          </div>
          <button className="phrase-prompt" type="button" onClick={() => onSpeak(writePhrase.it, true)} disabled={voiceBusy}>
            <span>{cloze.display}</span>
            <Volume2 size={18} />
          </button>
          <div className="typed-answer">
            <input
              value={writeAnswer}
              onChange={(event) => setWriteAnswer(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") submitWriting();
              }}
              disabled={Boolean(writeResult)}
              aria-label="Doplněné slovo"
              placeholder="napiš chybějící slovo"
            />
            <button className="primary-button" type="button" onClick={submitWriting} disabled={Boolean(writeResult) || !writeAnswer.trim()}>
              <Check size={18} />
              Zkontrolovat
            </button>
          </div>
          {writeResult ? (
            <div className={`answer-feedback ${writeResult === "correct" ? "is-correct" : "is-wrong"}`}>
              <strong>{writeResult === "correct" ? "Přesně" : "Správné slovo"}</strong>
              <span>{cloze.answer}</span>
              <button className="secondary-button" type="button" onClick={nextWriting}>
                Další
                <ChevronRight size={18} />
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {mode === "shadow" ? (
        <section className="drill-card">
          <div className="drill-topline">
            <span>Řekni nahlas po hlasu</span>
            <strong>{shadowIndex + 1}</strong>
          </div>
          <div className="shadow-phrase">
            <strong>{shadowPhrase.it}</strong>
            <small>{shadowPhrase.cs}</small>
          </div>
          <div className="drill-listen-actions">
            <button className="primary-button" type="button" onClick={() => onSpeak(shadowPhrase.it)} disabled={voiceBusy}>
              <Volume2 size={18} />
              Normálně
            </button>
            <button className="secondary-button" type="button" onClick={() => onSpeak(shadowPhrase.it, true)} disabled={voiceBusy}>
              <Ear size={18} />
              Pomalu
            </button>
          </div>
          <div className="shadow-actions">
            <button className="primary-button" type="button" onClick={markShadowDone} disabled={shadowDone}>
              <Check size={18} />
              Řekla jsem to
            </button>
            {shadowDone ? (
              <button className="secondary-button" type="button" onClick={nextShadow}>
                Další věta
                <ChevronRight size={18} />
              </button>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function CardsView({
  lesson,
  card,
  cardIndex,
  totalCards,
  flipped,
  setFlipped,
  advanceCard,
  resetCards,
  onSpeak,
  voiceBusy,
}: {
  lesson: Lesson;
  card: VocabItem | undefined;
  cardIndex: number;
  totalCards: number;
  flipped: boolean;
  setFlipped: (value: boolean) => void;
  advanceCard: (delta: number) => void;
  resetCards: () => void;
  onSpeak: (text: string, slow?: boolean) => void;
  voiceBusy: boolean;
}) {
  if (!card) {
    return (
      <div className="done-state">
        <Trophy size={42} />
        <h2>Kartičky hotové</h2>
        <p>{lesson.title} zůstává v hlavě o kousek pevněji.</p>
        <button className="primary-button" type="button" onClick={resetCards}>
          <RotateCcw size={18} />
          Zopakovat
        </button>
      </div>
    );
  }

  return (
    <div className="cards-view">
      <div className="surface-heading">
        <div>
          <span className="eyebrow">Kartička {cardIndex + 1} z {totalCards}</span>
          <h2>{lesson.title}</h2>
        </div>
        <div className="compact-audio-actions">
          <button className="icon-button" type="button" onClick={() => onSpeak(card.it, true)} disabled={voiceBusy} title="Pomalu" aria-label={`Pomalu ${card.it}`}>
            <Ear size={18} />
          </button>
          <button className="icon-button" type="button" onClick={() => onSpeak(card.it)} disabled={voiceBusy} title="Přehrát" aria-label={`Přehrát ${card.it}`}>
            <Volume2 size={19} />
          </button>
        </div>
      </div>

      <button className={`flashcard ${flipped ? "is-flipped" : ""}`} type="button" onClick={() => setFlipped(!flipped)}>
        <span>{flipped ? "česky" : "italsky"}</span>
        <strong>{flipped ? card.cs : card.it}</strong>
        <small>{flipped ? card.example : card.hint}</small>
      </button>

      <div className="card-controls">
        <button className="danger-button" type="button" onClick={() => advanceCard(-1)}>
          <X size={18} />
          Ještě ne
        </button>
        <button className="secondary-button" type="button" onClick={() => setFlipped(!flipped)}>
          <RotateCcw size={18} />
          Otočit
        </button>
        <button className="primary-button" type="button" data-action="known-card" onClick={() => advanceCard(1)}>
          <Check size={18} />
          Znám
        </button>
      </div>
    </div>
  );
}

function QuizView({
  lesson,
  quizDone,
  quizIndex,
  selectedAnswer,
  typedAnswer,
  quizScore,
  setTypedAnswer,
  submitTypedAnswer,
  answerQuiz,
  nextQuestion,
  markComplete,
}: {
  lesson: Lesson;
  quizDone: boolean;
  quizIndex: number;
  selectedAnswer: string | null;
  typedAnswer: string;
  quizScore: number;
  setTypedAnswer: (value: string) => void;
  submitTypedAnswer: (item: QuizItem) => void;
  answerQuiz: (value: string, item: QuizItem) => void;
  nextQuestion: () => void;
  markComplete: () => void;
}) {
  if (quizDone) {
    return (
      <div className="done-state">
        <Trophy size={42} />
        <h2>{quizScore} / {lesson.quiz.length}</h2>
        <p>{quizScore === lesson.quiz.length ? "Čistá práce." : "Další průchod to pěkně srovná."}</p>
        <button className="primary-button" type="button" onClick={markComplete}>
          <CalendarCheck size={18} />
          Zapsat porci
        </button>
      </div>
    );
  }

  const item = lesson.quiz[quizIndex];
  const isCorrect = selectedAnswer ? normalizeAnswer(selectedAnswer) === normalizeAnswer(item.answer) : false;

  return (
    <div className="quiz-view">
      <div className="surface-heading">
        <div>
          <span className="eyebrow">Otázka {quizIndex + 1} z {lesson.quiz.length}</span>
          <h2>{item.prompt}</h2>
        </div>
      </div>

      {item.options ? (
        <div className="choice-grid">
          {item.options.map((option, optionIndex) => {
            const optionCorrect = normalizeAnswer(option) === normalizeAnswer(item.answer);
            const selected = selectedAnswer === option;
            return (
              <button
                key={option}
                data-choice-index={optionIndex}
                className={`choice-button ${selected ? "is-selected" : ""} ${selectedAnswer && optionCorrect ? "is-correct" : ""}`}
                type="button"
                onClick={() => answerQuiz(option, item)}
                disabled={Boolean(selectedAnswer)}
              >
                {option}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="typed-answer">
          <input
            value={typedAnswer}
            onChange={(event) => setTypedAnswer(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") submitTypedAnswer(item);
            }}
            disabled={Boolean(selectedAnswer)}
            aria-label="Odpověď"
          />
          <button className="primary-button" type="button" onClick={() => submitTypedAnswer(item)} disabled={Boolean(selectedAnswer)}>
            <Check size={18} />
            Hotovo
          </button>
        </div>
      )}

      {selectedAnswer ? (
        <div className={`answer-feedback ${isCorrect ? "is-correct" : "is-wrong"}`}>
          <strong>{isCorrect ? "Správně" : "Správná odpověď"}</strong>
          <span>{item.answer}</span>
          <button className="secondary-button" type="button" data-action="next-question" onClick={nextQuestion}>
            Další
            <ChevronRight size={18} />
          </button>
        </div>
      ) : null}
    </div>
  );
}

function JourneyView({
  activeLessonId,
  activeLessonIndex,
  completedCounts,
  openLesson,
}: {
  activeLessonId: string;
  activeLessonIndex: number;
  completedCounts: Record<string, number>;
  openLesson: (lessonId: string, tab?: TabId) => void;
}) {
  return (
    <div className="journey-view">
      <div className="surface-heading">
        <div>
          <span className="eyebrow">Cesta</span>
          <h2>Malé jisté kroky</h2>
        </div>
        <span className="journey-position">
          <Home size={17} />
          {activeLessonIndex + 1}/{lessons.length}
        </span>
      </div>

      <div className="journey-grid">
        {lessons.map((lesson) => {
          const count = completedCounts[lesson.id] ?? 0;
          const active = lesson.id === activeLessonId;
          return (
            <button
              key={lesson.id}
              type="button"
              className={`journey-tile ${active ? "is-active" : ""}`}
              data-accent={lesson.accent}
              onClick={() => openLesson(lesson.id)}
            >
              <span className="journey-day">{lesson.day}</span>
              <strong>{lesson.title}</strong>
              <small>{lesson.goal}</small>
              <span className="journey-count">{count ? `${count}x hotovo` : `${lesson.minutes} min`}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default App;
