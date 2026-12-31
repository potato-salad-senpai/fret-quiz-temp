(() => {
  'use strict';

  const STORAGE_KEY = 'fret_quiz_temp_cfg_v1';
  const GRADE_GUARD_MS = 200;
  const SAVE_FEEDBACK_MS = 900;
  const MIN_FRET = 0;
  const MAX_FRET = 22;
  const VALID_STRINGS = [1, 2, 3, 4, 5, 6];
  const VALID_NOTE_TYPES = ['natural', 'accidentals', 'all'];
  const PRESET_SLOTS = ['p1', 'p2', 'p3'];

  // 標準チューニングの開放弦 MIDI 番号
  const STANDARD_TUNING_MIDI = {
    6: 40,
    5: 45,
    4: 50,
    3: 55,
    2: 59,
    1: 64,
  };

  const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const NATURAL_PCS = new Set([0, 2, 4, 5, 7, 9, 11]);

  const DEFAULT_CONFIG = {
    strings: [1, 2, 3, 4, 5, 6],
    minFret: 0,
    maxFret: 22,
    noteType: 'all',
  };

  const DEFAULT_PRESETS = {
    p1: { strings: [1, 2, 3, 4, 5, 6], minFret: 0, maxFret: 12, noteType: 'all' },
    p2: { strings: [5, 6], minFret: 0, maxFret: 12, noteType: 'natural' },
    p3: { strings: [1, 2, 3, 4, 5, 6], minFret: 0, maxFret: 22, noteType: 'all' },
  };

  const el = {
    topbar: document.getElementById('topbar'),
    statusRound: document.getElementById('status-round'),
    statusProgress: document.getElementById('status-progress'),
    statusMissed: document.getElementById('status-missed'),
    btnConfig: document.getElementById('btn-config'),
    configPanel: document.getElementById('config-panel'),
    cfgStrings: document.getElementById('cfg-strings'),
    cfgMinFret: document.getElementById('cfg-min-fret'),
    cfgMaxFret: document.getElementById('cfg-max-fret'),
    cfgNoteType: document.getElementById('cfg-note-type'),
    cfgPresetSlots: document.getElementById('cfg-preset-slots'),
    btnSavePreset: document.getElementById('btn-save-preset'),
    stagePresetBar: document.getElementById('stage-preset-bar'),
    cfgCardCount: document.getElementById('cfg-card-count'),
    btnResetDeck: document.getElementById('btn-reset-deck'),
    btnCloseConfig: document.getElementById('btn-close-config'),
    cardView: document.getElementById('card-view'),
    emptyView: document.getElementById('empty-view'),
    promptArea: document.getElementById('prompt-area'),
    promptText: document.getElementById('prompt-text'),
    promptHint: document.getElementById('prompt-hint'),
    answerSlot: document.getElementById('answer-slot'),
    answerNote: document.getElementById('answer-note'),
    btnReveal: document.getElementById('btn-reveal'),
    gradeActions: document.getElementById('grade-actions'),
    btnMiss: document.getElementById('btn-miss'),
    btnOk: document.getElementById('btn-ok'),
  };

  const state = {
    config: loadConfig(),
    configOpen: false,
    baseDeck: [],
    deck: [],
    currentIndex: 0,
    cycleNumber: 1,
    isReviewRound: false,
    isRevealed: false,
    revealedAt: 0,
    saveFeedbackTimer: null,
    saveFeedbackText: '',
    missedMap: new Map(),
  };

  function clampInt(value, min, max, fallback) {
    const num = Number(value);
    if (!Number.isInteger(num)) {
      return fallback;
    }
    return Math.min(max, Math.max(min, num));
  }

  function cloneCondition(cond) {
    return {
      strings: [...cond.strings],
      minFret: cond.minFret,
      maxFret: cond.maxFret,
      noteType: cond.noteType,
    };
  }

  function sanitizeCondition(raw, fallback) {
    const base = fallback || DEFAULT_CONFIG;
    if (!raw || typeof raw !== 'object') {
      return cloneCondition(base);
    }

    const strings = Array.isArray(raw.strings)
      ? Array.from(
          new Set(
            raw.strings
              .map((v) => Number(v))
              .filter((v) => Number.isInteger(v) && VALID_STRINGS.includes(v)),
          ),
        ).sort((a, b) => a - b)
      : [...base.strings];

    const minFret = clampInt(raw.minFret, MIN_FRET, MAX_FRET, base.minFret);
    const maxFret = Math.max(
      minFret,
      clampInt(raw.maxFret, MIN_FRET, MAX_FRET, base.maxFret),
    );
    const noteType = VALID_NOTE_TYPES.includes(raw.noteType) ? raw.noteType : base.noteType;

    return { strings, minFret, maxFret, noteType };
  }

  function buildDefaultPresets() {
    const presets = {};
    PRESET_SLOTS.forEach((slot) => {
      presets[slot] = cloneCondition(DEFAULT_PRESETS[slot]);
    });
    return presets;
  }

  function sanitizeConfig(raw) {
    // 既存のフラット v1 保存データと互換性を保ちつつプリセット領域を補完する
    const condition = sanitizeCondition(raw, DEFAULT_CONFIG);
    const activePreset =
      raw && typeof raw === 'object' && PRESET_SLOTS.includes(raw.activePreset)
        ? raw.activePreset
        : 'p1';
    const rawPresets = raw && typeof raw === 'object' && raw.presets && typeof raw.presets === 'object'
      ? raw.presets
      : {};
    const presets = {};
    PRESET_SLOTS.forEach((slot) => {
      presets[slot] = sanitizeCondition(rawPresets[slot], DEFAULT_PRESETS[slot]);
    });

    return { ...condition, activePreset, presets };
  }

  function loadConfig() {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (!saved) {
        return { ...cloneCondition(DEFAULT_CONFIG), activePreset: 'p1', presets: buildDefaultPresets() };
      }
      return sanitizeConfig(JSON.parse(saved));
    } catch (_err) {
      return { ...cloneCondition(DEFAULT_CONFIG), activePreset: 'p1', presets: buildDefaultPresets() };
    }
  }

  function saveConfig(config) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch (_err) {
      // プライベートブラウジング等で保存不可でもクイズ動作は継続する
    }
  }

  function pitchClassLabel(midi) {
    const pc = midi % 12;
    if (NATURAL_PCS.has(pc)) {
      return SHARP_NAMES[pc];
    }
    return `${SHARP_NAMES[pc]} / ${FLAT_NAMES[pc]}`;
  }

  function formatCardKey(stringNum, fret) {
    return `S${stringNum}-${String(fret).padStart(2, '0')}F`;
  }

  function buildDeck(config) {
    const cards = [];
    for (const stringNum of config.strings) {
      const openMidi = STANDARD_TUNING_MIDI[stringNum];
      for (let fret = config.minFret; fret <= config.maxFret; fret += 1) {
        const midi = openMidi + fret;
        const isNatural = NATURAL_PCS.has(midi % 12);
        if (config.noteType === 'natural' && !isNatural) {
          continue;
        }
        if (config.noteType === 'accidentals' && isNatural) {
          continue;
        }
        cards.push({
          key: formatCardKey(stringNum, fret),
          string: stringNum,
          fret,
          midi,
          pitchClassLabel: pitchClassLabel(midi),
        });
      }
    }
    return cards;
  }

  function shuffleDeck(cards, avoidFirstKey) {
    const copy = cards.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    // ラウンド切り替え直後に同じ問題が連続するのを防ぐ
    if (copy.length > 1 && avoidFirstKey && copy[0].key === avoidFirstKey) {
      const swapIndex = 1 + Math.floor(Math.random() * (copy.length - 1));
      const tmp = copy[0];
      copy[0] = copy[swapIndex];
      copy[swapIndex] = tmp;
    }
    return copy;
  }

  function currentCard() {
    if (state.deck.length === 0 || state.currentIndex >= state.deck.length) {
      return null;
    }
    return state.deck[state.currentIndex];
  }

  function resetQuizDeck() {
    state.baseDeck = buildDeck(state.config);
    state.deck = shuffleDeck(state.baseDeck, null);
    state.currentIndex = 0;
    state.cycleNumber = 1;
    state.isReviewRound = false;
    state.isRevealed = false;
    state.revealedAt = 0;
    state.missedMap.clear();
  }

  function revealAnswer() {
    if (state.configOpen || state.isRevealed || !currentCard()) {
      return;
    }
    state.isRevealed = true;
    state.revealedAt = Date.now();
    render();
  }

  function gradeCurrent(isCorrect) {
    if (state.configOpen || !state.isRevealed) {
      return;
    }
    // 解答表示直後のダブルタップで誤採点されるのを防ぐ
    if (Date.now() - state.revealedAt < GRADE_GUARD_MS) {
      return;
    }
    const card = currentCard();
    if (!card) {
      return;
    }

    const lastCardKey = card.key;
    if (!isCorrect) {
      state.missedMap.set(card.key, card);
    }

    state.currentIndex += 1;
    state.isRevealed = false;

    if (state.currentIndex >= state.deck.length) {
      if (state.missedMap.size > 0) {
        state.isReviewRound = true;
        state.deck = shuffleDeck(Array.from(state.missedMap.values()), lastCardKey);
        state.missedMap.clear();
      } else {
        state.isReviewRound = false;
        state.cycleNumber += 1;
        state.deck = shuffleDeck(state.baseDeck, lastCardKey);
      }
      state.currentIndex = 0;
    }

    render();
  }

  function setConfigOpen(open) {
    state.configOpen = open;
    render();
  }

  function populateFretSelects() {
    const buildOptions = (selectEl) => {
      selectEl.innerHTML = '';
      for (let fret = MIN_FRET; fret <= MAX_FRET; fret += 1) {
        const opt = document.createElement('option');
        opt.value = String(fret);
        opt.textContent = fret === 0 ? '0F (Open)' : `${fret}F`;
        selectEl.appendChild(opt);
      }
    };
    buildOptions(el.cfgMinFret);
    buildOptions(el.cfgMaxFret);
  }

  function syncTopbarOffset() {
    const height = Math.round(el.topbar.getBoundingClientRect().height);
    if (height > 0) {
      el.configPanel.style.top = `${height}px`;
    }
  }

  function renderConfig() {
    const stringButtons = el.cfgStrings.querySelectorAll('button[data-string]');
    stringButtons.forEach((btn) => {
      const s = Number(btn.dataset.string);
      btn.setAttribute('aria-pressed', String(state.config.strings.includes(s)));
    });

    el.cfgMinFret.value = String(state.config.minFret);
    el.cfgMaxFret.value = String(state.config.maxFret);

    const typeButtons = el.cfgNoteType.querySelectorAll('button[data-note-type]');
    typeButtons.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(state.config.noteType === btn.dataset.noteType));
    });

    const count = state.baseDeck.length;
    el.cfgCardCount.textContent = count === 1 ? '1 CARD' : `${count} CARDS`;

    el.configPanel.hidden = !state.configOpen;
    el.btnConfig.setAttribute('aria-expanded', String(state.configOpen));
    el.btnConfig.classList.toggle('is-active', state.configOpen);
    el.btnConfig.textContent = state.configOpen ? 'CLOSE' : 'CONFIG';

    if (state.configOpen) {
      syncTopbarOffset();
    }
  }

  function renderStatus() {
    el.statusRound.textContent = state.isReviewRound ? 'REVIEW' : `CYCLE ${state.cycleNumber}`;
    el.statusRound.classList.toggle('is-review', state.isReviewRound);

    const total = state.deck.length;
    const current = total > 0 ? Math.min(state.currentIndex + 1, total) : 0;
    el.statusProgress.textContent = `${current}/${total}`;

    const missedCount = state.missedMap.size;
    el.statusMissed.hidden = missedCount === 0;
    el.statusMissed.textContent = `MISS ${missedCount}`;
  }

  function renderStage() {
    const card = currentCard();
    if (!card) {
      el.cardView.hidden = true;
      el.emptyView.hidden = false;
      el.btnReveal.hidden = false;
      el.btnReveal.disabled = true;
      el.gradeActions.hidden = true;
      return;
    }

    el.cardView.hidden = false;
    el.emptyView.hidden = true;
    el.promptText.textContent = `String ${card.string}, Fret ${card.fret}`;
    el.promptArea.classList.toggle('is-revealed', state.isRevealed);
    el.promptArea.setAttribute('tabindex', state.isRevealed ? '-1' : '0');
    el.promptHint.hidden = state.isRevealed;

    el.answerSlot.classList.toggle('is-revealed', state.isRevealed);
    el.answerNote.textContent = state.isRevealed ? card.pitchClassLabel : '';

    el.btnReveal.hidden = state.isRevealed;
    el.btnReveal.disabled = false;
    el.gradeActions.hidden = !state.isRevealed;
  }

  function clearSaveFeedback() {
    if (state.saveFeedbackTimer !== null) {
      window.clearTimeout(state.saveFeedbackTimer);
      state.saveFeedbackTimer = null;
    }
    state.saveFeedbackText = '';
  }

  function renderPresetControls() {
    const active = state.config.activePreset;
    const syncGroup = (container) => {
      if (!container) {
        return;
      }
      container.querySelectorAll('button[data-preset]').forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.dataset.preset === active));
      });
    };
    syncGroup(el.stagePresetBar);
    syncGroup(el.cfgPresetSlots);

    if (el.btnSavePreset) {
      const defaultLabel = `SAVE TO ${active.toUpperCase()}`;
      el.btnSavePreset.textContent = state.saveFeedbackText || defaultLabel;
      el.btnSavePreset.classList.toggle('is-saved', Boolean(state.saveFeedbackText));
    }
  }

  function render() {
    renderStatus();
    renderConfig();
    renderPresetControls();
    renderStage();
  }

  function applyConfigChange(patch) {
    // プリセット自体は明示的に SAVE を押したときだけ上書きする
    state.config = sanitizeConfig({ ...state.config, ...patch });
    saveConfig(state.config);
    resetQuizDeck();
    render();
  }

  function selectPreset(slot) {
    if (!PRESET_SLOTS.includes(slot)) {
      return;
    }
    const presetCond = sanitizeCondition(state.config.presets[slot], DEFAULT_PRESETS[slot]);
    clearSaveFeedback();
    state.config = sanitizeConfig({
      ...state.config,
      ...presetCond,
      activePreset: slot,
    });
    saveConfig(state.config);
    resetQuizDeck();
    render();
  }

  function saveCurrentToPreset() {
    const slot = state.config.activePreset;
    const snapshot = cloneCondition(state.config);
    state.config = {
      ...state.config,
      presets: {
        ...state.config.presets,
        [slot]: snapshot,
      },
    };
    saveConfig(state.config);

    clearSaveFeedback();
    state.saveFeedbackText = `SAVED TO ${slot.toUpperCase()}`;
    renderPresetControls();
    state.saveFeedbackTimer = window.setTimeout(() => {
      state.saveFeedbackTimer = null;
      state.saveFeedbackText = '';
      renderPresetControls();
    }, SAVE_FEEDBACK_MS);
  }

  function bindEvents() {
    el.btnConfig.addEventListener('click', () => {
      setConfigOpen(!state.configOpen);
    });

    el.btnCloseConfig.addEventListener('click', () => {
      setConfigOpen(false);
    });

    el.btnResetDeck.addEventListener('click', () => {
      resetQuizDeck();
      state.configOpen = false;
      render();
    });

    el.cfgStrings.addEventListener('click', (ev) => {
      const btn = ev.target.closest('button[data-string]');
      if (!btn) {
        return;
      }
      const s = Number(btn.dataset.string);
      const exists = state.config.strings.includes(s);
      const nextStrings = exists
        ? state.config.strings.filter((item) => item !== s)
        : [...state.config.strings, s].sort((a, b) => a - b);
      applyConfigChange({ strings: nextStrings });
    });

    el.cfgMinFret.addEventListener('change', () => {
      const nextMin = Number(el.cfgMinFret.value);
      const nextMax = nextMin > state.config.maxFret ? nextMin : state.config.maxFret;
      applyConfigChange({ minFret: nextMin, maxFret: nextMax });
    });

    el.cfgMaxFret.addEventListener('change', () => {
      const nextMax = Number(el.cfgMaxFret.value);
      const nextMin = nextMax < state.config.minFret ? nextMax : state.config.minFret;
      applyConfigChange({ minFret: nextMin, maxFret: nextMax });
    });

    el.cfgNoteType.addEventListener('click', (ev) => {
      const btn = ev.target.closest('button[data-note-type]');
      if (!btn) {
        return;
      }
      const nextType = btn.dataset.noteType;
      if (nextType && nextType !== state.config.noteType) {
        applyConfigChange({ noteType: nextType });
      }
    });

    const bindPresetGroup = (container) => {
      container.addEventListener('click', (ev) => {
        const btn = ev.target.closest('button[data-preset]');
        if (!btn) {
          return;
        }
        selectPreset(btn.dataset.preset);
      });
    };
    bindPresetGroup(el.stagePresetBar);
    bindPresetGroup(el.cfgPresetSlots);

    el.btnSavePreset.addEventListener('click', () => {
      saveCurrentToPreset();
    });

    el.promptArea.addEventListener('click', () => {
      revealAnswer();
    });

    el.btnReveal.addEventListener('click', () => {
      revealAnswer();
    });

    el.btnMiss.addEventListener('click', () => {
      gradeCurrent(false);
    });

    el.btnOk.addEventListener('click', () => {
      gradeCurrent(true);
    });

    window.addEventListener('resize', () => {
      if (state.configOpen) {
        syncTopbarOffset();
      }
    });

    document.addEventListener('keydown', (ev) => {
      const tag = ev.target && ev.target.tagName ? ev.target.tagName.toLowerCase() : '';
      if (ev.key === 'Escape' && state.configOpen) {
        ev.preventDefault();
        setConfigOpen(false);
        return;
      }
      if (state.configOpen || tag === 'select' || tag === 'input' || tag === 'textarea') {
        return;
      }

      if (!state.isRevealed) {
        if (ev.key === ' ' || ev.key === 'Enter') {
          if (tag === 'button' && ev.key === 'Enter') {
            return;
          }
          ev.preventDefault();
          revealAnswer();
        }
        return;
      }

      if (ev.key === '1' || ev.key === 'ArrowLeft') {
        ev.preventDefault();
        gradeCurrent(false);
      } else if (ev.key === '2' || ev.key === 'ArrowRight') {
        ev.preventDefault();
        gradeCurrent(true);
      }
    });
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) {
      return;
    }
    const isSecureOrigin =
      window.location.protocol === 'https:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1';
    if (!isSecureOrigin) {
      return;
    }
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  populateFretSelects();
  resetQuizDeck();
  bindEvents();
  render();
  registerServiceWorker();
})();
