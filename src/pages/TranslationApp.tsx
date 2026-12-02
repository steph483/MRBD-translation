import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
} from "react";
import {
  Button,
  ButtonGroup,
  ButtonGroupAlignment,
  InputTextView,
  ListItem,
  SubNavigationPager,
  SubtitleTextColor,
  TextColor,
  TextStyle,
  TextView,
  VerticalList,
  type ButtonHandle,
} from "@wearables-ui-toolkit/mrbd";
import { GermanKaraokeText } from "../components/GermanKaraokeText";
import { SwipeToDelete } from "../components/SwipeToDelete";
import {
  clearIcon,
  deleteIcon,
  hearIcon,
  savedFilledIcon,
  savedTabIcon,
  settingsTabIcon,
  translateTabIcon,
} from "../icons";
import {
  isSupportedPair,
  langLabel,
  loadSettings,
  persistSettings,
  type AppSettings,
} from "../lib/settings";
import { loadSavedPhrases, persistSavedPhrases } from "../lib/storage";
import { translateEnglish } from "../lib/translate";
import { playGermanNetworkTts, stopSpeech } from "../lib/tts";
import type { Phrase, SavedPhrase } from "../lib/types";
import { SettingsPage } from "./SettingsPage";

const PAGE_SAVED = 0;
const PAGE_TRANSLATE = 1;
const PAGE_SETTINGS = 2;

const NAV_ITEMS = [
  { label: "Saved", icon: savedTabIcon },
  { label: "Translate", icon: translateTabIcon },
  { label: "Settings", icon: settingsTabIcon },
] as const;

export function TranslationApp() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const actionDockRef = useRef<HTMLDivElement | null>(null);
  const resultBlockRef = useRef<HTMLDivElement | null>(null);
  const hearButtonRef = useRef<ButtonHandle | null>(null);
  const [pageIndex, setPageIndex] = useState(PAGE_TRANSLATE);
  const [english, setEnglish] = useState("");
  const [current, setCurrent] = useState<Phrase | null>(null);
  const [saved, setSaved] = useState<SavedPhrase[]>(() => loadSavedPhrases());
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [status, setStatus] = useState("Enter English, then Search.");
  const [statusError, setStatusError] = useState(false);
  const [translating, setTranslating] = useState(false);
  /** Karaoke active word while German Hear plays; null when idle. */
  const [activeWordIndex, setActiveWordIndex] = useState<number | null>(null);

  useEffect(() => {
    const audio = new Audio();
    audio.preload = "none";
    audio.setAttribute("referrerpolicy", "no-referrer");
    audio.hidden = true;
    document.body.appendChild(audio);
    audioRef.current = audio;
    return () => {
      stopSpeech(audio);
      audio.remove();
      audioRef.current = null;
    };
  }, []);

  /** Keep the phonetic spelling inside the scroll area above the action dock. */
  useEffect(() => {
    if (!current) return;
    const block = resultBlockRef.current;
    const scroller = block?.closest(".translate-top");
    if (!block || !(scroller instanceof HTMLElement)) return;

    const place = () => {
      const view = scroller.getBoundingClientRect();
      const rect = block.getBoundingClientRect();
      const overflow = rect.bottom - view.bottom;
      if (overflow > 4) scroller.scrollTop += overflow + 8;
      scroller.dataset.phoneticScroll = String(Math.round(scroller.scrollTop));
    };

    place();
    const frame = requestAnimationFrame(place);
    const soon = window.setTimeout(place, 50);
    const later = window.setTimeout(place, 300);
    const observer = new ResizeObserver(place);
    observer.observe(block);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(soon);
      window.clearTimeout(later);
      observer.disconnect();
    };
  }, [current]);

  const pairSupported = isSupportedPair(
    settings.sourceLang,
    settings.targetLang,
  );

  const pairLabel = `${langLabel(settings.sourceLang)} → ${langLabel(settings.targetLang)}`;
  const pairShort = `${settings.sourceLang.toUpperCase()} → ${settings.targetLang.toUpperCase()}`;

  const alreadySaved = useMemo(() => {
    if (!current) return false;
    return saved.some(
      (p) =>
        p.english.toLowerCase() === current.english.toLowerCase() &&
        p.german.toLowerCase() === current.german.toLowerCase(),
    );
  }, [current, saved]);

  const updateStatus = useCallback((message: string, isError = false) => {
    setStatus(message);
    setStatusError(isError);
  }, []);

  const persist = useCallback(
    (next: SavedPhrase[]) => {
      setSaved(next);
      if (!persistSavedPhrases(next)) {
        updateStatus("Could not save to local storage.", true);
      }
    },
    [updateStatus],
  );

  const onSettingsChange = useCallback(
    (next: AppSettings) => {
      setSettings(next);
      if (!persistSettings(next)) {
        updateStatus("Could not save settings.", true);
      }
    },
    [updateStatus],
  );

  const clearHighlight = useCallback(() => {
    setActiveWordIndex(null);
  }, []);

  const onClear = useCallback(() => {
    stopSpeech(audioRef.current);
    clearHighlight();
    setEnglish("");
    setCurrent(null);
    setTranslating(false);
    updateStatus("Enter English, then Search.");
  }, [clearHighlight, updateStatus]);

  const onTranslate = useCallback(
    async (text: string) => {
      const value = text.trim();
      if (!value) {
        updateStatus("Enter an English phrase first.", true);
        return;
      }
      if (!pairSupported) {
        updateStatus(
          `Coming soon — only English → German translates today (you chose ${pairLabel}).`,
          true,
        );
        return;
      }
      // Drop prior result immediately so old German/phonetics never linger.
      stopSpeech(audioRef.current);
      clearHighlight();
      setEnglish(value);
      setCurrent(null);
      setTranslating(true);
      updateStatus("Translating…");
      try {
        const phrase = await translateEnglish(value);
        setCurrent(phrase);
        updateStatus("Ready — hear or save.");
      } catch (err) {
        setCurrent(null);
        updateStatus(
          err instanceof Error ? err.message : "Translation failed.",
          true,
        );
      } finally {
        setTranslating(false);
      }
    },
    [clearHighlight, pairLabel, pairSupported, updateStatus],
  );

  const onHearGerman = useCallback(async () => {
    if (!current) return;
    const phrase = current.german;
    clearHighlight();
    updateStatus("Playing German audio…");
    try {
      const { status: nextStatus, isError } = await playGermanNetworkTts(
        audioRef.current,
        phrase,
        {
          rate: settings.readingSpeed,
          onWordHighlight: setActiveWordIndex,
        },
      );
      clearHighlight();
      if (nextStatus === "Superseded by a newer Hear.") return;
      updateStatus(nextStatus, isError);
    } catch (err) {
      clearHighlight();
      updateStatus(
        err instanceof Error
          ? `German Hear failed — ${err.message}`
          : "German Hear failed.",
        true,
      );
    }
  }, [clearHighlight, current, settings.readingSpeed, updateStatus]);

  const onSave = useCallback(() => {
    if (!current) return;
    if (alreadySaved) {
      updateStatus("Already saved.");
      return;
    }
    const entry: SavedPhrase = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      english: current.english,
      german: current.german,
      phonetic: current.phonetic,
      savedAt: Date.now(),
    };
    persist([entry, ...saved]);
    updateStatus("Saved.");
  }, [alreadySaved, current, persist, saved, updateStatus]);

  const onDeleteSaved = useCallback(
    (id: string) => {
      persist(saved.filter((p) => p.id !== id));
      updateStatus("Removed.");
    },
    [persist, saved, updateStatus],
  );

  const onUseSaved = useCallback(
    (phrase: SavedPhrase) => {
      setEnglish(phrase.english);
      setCurrent({
        english: phrase.english,
        german: phrase.german,
        phonetic: phrase.phonetic,
      });
      updateStatus("Loaded saved phrase — ready to Hear.");
      setPageIndex(PAGE_TRANSLATE);
    },
    [updateStatus],
  );

  /** When directional focus enters the bottom strip, land on Hear first. */
  const onActionDockFocusCapture = useCallback((event: FocusEvent) => {
    const dock = actionDockRef.current;
    const hearEl = hearButtonRef.current?.getElement();
    if (!dock || !hearEl) return;
    const fromOutside =
      !(event.relatedTarget instanceof Node) ||
      !dock.contains(event.relatedTarget);
    if (!fromOutside) return;
    if (hearEl.contains(event.target as Node)) return;
    if (hearEl.getAttribute("aria-disabled") === "true") return;
    queueMicrotask(() => {
      hearEl.focus();
    });
  }, []);

  return (
    <SubNavigationPager
      items={[...NAV_ITEMS]}
      currentPageIndex={pageIndex}
      onPageChange={(next) => setPageIndex(next)}
      defaultPageIndex={PAGE_TRANSLATE}
      homeIndex={PAGE_TRANSLATE}
      ariaLabel="Translation pages"
    >
      {/* Left: Saved */}
      <VerticalList insetForHeader ariaLabel="Saved phrases">
        {saved.length === 0 ? (
          <div className="empty-saved">
            <TextView
              as="p"
              textStyle={TextStyle.BODY2}
              textColor={TextColor.SECONDARY}
            >
              No saved phrases
            </TextView>
          </div>
        ) : (
          saved.map((phrase) => (
            <SwipeToDelete
              key={phrase.id}
              onNavigateRight={() => setPageIndex(PAGE_TRANSLATE)}
              actions={[
                {
                  icon: deleteIcon,
                  contentDescription: "Delete",
                  onClick: () => onDeleteSaved(phrase.id),
                },
              ]}
            >
              <ListItem
                title={phrase.english}
                subtitle={`Translation: ${phrase.german}`}
                subtitleTextColor={SubtitleTextColor.SECONDARY}
                onClick={() => onUseSaved(phrase)}
              />
            </SwipeToDelete>
          ))
        )}
      </VerticalList>

      {/* Center / home: Translate */}
      <div className="translate-shell">
        <div className="translate-top">
          <div className="translate-header">
            <TextView as="h1" textStyle={TextStyle.HEADING2}>
              {pairShort}
            </TextView>
            {!pairSupported ? (
              <TextView
                as="p"
                textStyle={TextStyle.META2}
                textColor={TextColor.SECONDARY}
              >
                Translate works for EN → DE only
              </TextView>
            ) : null}
          </div>

          <div className="composer">
            <InputTextView
              text={english}
              onTextChange={setEnglish}
              hint="English phrase"
              actionLabel="Search"
              showLoader={translating}
              loadingLabel="Translating"
              onSend={onTranslate}
              inputProps={{ maxLength: 280, autoComplete: "off" }}
            />
          </div>

          <TextView
            as="p"
            className="status-line"
            textStyle={TextStyle.META2}
            textColor={statusError ? TextColor.ACCENT : TextColor.SECONDARY}
            role="status"
          >
            {status}
          </TextView>

          {current ? (
            <div className="result-block" ref={resultBlockRef}>
              <TextView
                as="p"
                textStyle={TextStyle.META3}
                textColor={TextColor.SECONDARY}
              >
                German
              </TextView>
              <GermanKaraokeText
                text={current.german}
                activeWordIndex={activeWordIndex}
              />
              <TextView
                as="p"
                textStyle={TextStyle.META3}
                textColor={TextColor.SECONDARY}
              >
                Phonetic
              </TextView>
              <TextView
                as="p"
                textStyle={TextStyle.BODY1_EMPHASIZED}
                textColor={TextColor.PRIMARY}
              >
                {current.phonetic}
              </TextView>
            </div>
          ) : null}
        </div>

        <div
          ref={actionDockRef}
          className="action-dock"
          aria-label="Translation actions"
          onFocusCapture={onActionDockFocusCapture}
        >
          <ButtonGroup alignment={ButtonGroupAlignment.CENTER}>
            <Button
              ref={hearButtonRef}
              title="Hear"
              icon={hearIcon}
              alwaysShowText
              disabled={!current}
              onClick={() => {
                void onHearGerman();
              }}
            />
            <Button
              title={alreadySaved ? "Saved" : "Save"}
              icon={alreadySaved ? savedFilledIcon : savedTabIcon}
              alwaysShowText
              disabled={!current || alreadySaved}
              onClick={onSave}
            />
            <Button
              title="Clear"
              icon={clearIcon}
              alwaysShowText
              disabled={!english && !current && !translating}
              onClick={onClear}
            />
          </ButtonGroup>
        </div>
      </div>

      {/* Right: Settings */}
      <SettingsPage settings={settings} onChange={onSettingsChange} />
    </SubNavigationPager>
  );
}
