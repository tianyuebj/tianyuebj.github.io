(() => {
  'use strict';

  const { WORDS, FIXED_WORDS, SLOT_META, ACTS, TOTAL_EASTER_EGGS } = window.ScissorsEngine;
  const SFX = window.ScissorsAudio;
  const $ = (id) => document.getElementById(id);

  const FOCUS_GLOSS_RADIUS = 76;

  const state = {
    actIdx: 0,
    slots: {},
    undoStack: [],
    held: null, // { wordId, fromSlot }
    moves: 0,
    fogMode: false,
    clearedActs: new Set(),
    discoveredEggs: new Set(),
    dragState: null,
    longPressTimer: null,
    pointerX: 0,
    pointerY: 0,
    hasPointerMoved: false,
    spaceLantern: false,
    pinnedLantern: false,
    nudgeWatashi: false,
    hintLevel: 0
  };

  // Crisp 16x16 brass pixel ticket-scissors SVG for held cursor state
  const PIXEL_SCISSORS_SVG = `
    <svg class="pixel-scissors-icon" viewBox="0 0 16 16" shape-rendering="crispEdges">
      <path fill="#e8b85c" d="M2 2h4v2H4v2H2V2zm0 8h2v2h2v2H2v-4zm4-4h3v1h2v1h3v1h-3v1H9v1H6V9h2V7H6V6z"/>
      <path fill="#fff1c4" d="M9 7h4v1H9V7z"/>
    </svg>
  `;

  function currentAct() {
    return ACTS[state.actIdx];
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function clearLongPress() {
    if (state.longPressTimer) {
      clearTimeout(state.longPressTimer);
      state.longPressTimer = null;
    }
  }

  function isLanternOn() {
    return state.spaceLantern || state.pinnedLantern;
  }

  function triggerLanternFlicker() {
    document.body.classList.remove('lantern-flicker');
    void document.body.offsetWidth;
    document.body.classList.add('lantern-flicker');
    setTimeout(() => document.body.classList.remove('lantern-flicker'), 360);
  }

  function syncLanternVisuals() {
    const focusActive = isLanternOn();
    document.body.classList.toggle('lantern-active', focusActive);
    const lbl = $('lanternBtnLabel');
    if (lbl) lbl.textContent = state.pinnedLantern ? '聚光破译中 · 移灯查词' : 'SPACE 聚光破译';

    let lx = state.pointerX;
    let ly = state.pointerY;
    if (!state.hasPointerMoved) {
      const firstChip = document.querySelector('#stageGrid .word-chip');
      if (firstChip) {
        const r = firstChip.getBoundingClientRect();
        lx = r.left + r.width / 2;
        ly = r.top + r.height / 2;
      } else {
        lx = window.innerWidth * 0.28;
        ly = window.innerHeight * 0.36;
      }
    }

    const board = $('stageBoard');
    const overlay = $('lanternOverlay');
    if (board && overlay) {
      const bR = board.getBoundingClientRect();
      overlay.style.setProperty('--slx', `${lx - bR.left}px`);
      overlay.style.setProperty('--sly', `${ly - bR.top}px`);
    }

    if (!focusActive) {
      document.querySelectorAll('.lit-by-lantern').forEach((el) => el.classList.remove('lit-by-lantern'));
      return;
    }

    // Illuminate snippable chips inside focus beam (gloss floats ABOVE)
    document.querySelectorAll('.word-chip').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const closestX = Math.max(r.left, Math.min(lx, r.right));
      const closestY = Math.max(r.top, Math.min(ly, r.bottom));
      const dist = Math.hypot(lx - closestX, ly - closestY);
      el.classList.toggle('lit-by-lantern', dist <= FOCUS_GLOSS_RADIUS);
    });

    // Illuminate ONLY the single closest fixed word inside focus beam (gloss floats BELOW -> zero collision!)
    let bestFixed = null;
    let bestFixedDist = Infinity;
    document.querySelectorAll('.fixed-word').forEach((el) => {
      el.classList.remove('lit-by-lantern');
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const closestX = Math.max(r.left, Math.min(lx, r.right));
      const closestY = Math.max(r.top, Math.min(ly, r.bottom));
      const dist = Math.hypot(lx - closestX, ly - closestY);
      if (dist <= FOCUS_GLOSS_RADIUS && dist < bestFixedDist) {
        bestFixedDist = dist;
        bestFixed = el;
      }
    });
    if (bestFixed) bestFixed.classList.add('lit-by-lantern');
  }

  function loadAct(actIdx) {
    state.actIdx = actIdx;
    const act = currentAct();
    state.slots = { ...act.initialSlots };
    state.undoStack = [];
    state.held = null;
    state.moves = 0;
    state.pinnedLantern = false;
    state.nudgeWatashi = false;
    state.hintLevel = 0;
    $('clearOverlay').classList.remove('open');
    document.body.classList.toggle('no-pocket', !act.usePocket);
    renderAll();
    syncLanternVisuals();
  }

  function getSlotAccept(slotId) {
    if (slotId === 'pocket_0' || slotId === 'pocket_1') return 'ANY';
    for (const r of currentAct().rules) {
      for (const seg of r.segments) {
        if (seg.slot === slotId) return seg.accept;
      }
    }
    return 'N';
  }

  function isCompatible(wordId, targetSlotId) {
    const accept = getSlotAccept(targetSlotId);
    if (accept === 'ANY') return true;
    return WORDS[wordId].type === accept;
  }

  function undo() {
    if (state.held) {
      cancelHeld();
      return;
    }
    if (state.undoStack.length === 0) return;
    state.slots = state.undoStack.pop();
    state.moves = Math.max(0, state.moves - 1);
    SFX.undo();
    renderAll();
  }

  function cancelHeld() {
    if (!state.held) return;
    if (state.slots[state.held.fromSlot] === null) {
      state.slots[state.held.fromSlot] = state.held.wordId;
    }
    state.held = null;
    SFX.undo();
    renderAll();
  }

  function handleSlotClick(slotId) {
    if (state.pinnedLantern) {
      state.pinnedLantern = false;
      syncLanternVisuals();
    }
    state.nudgeWatashi = false;
    state.hintLevel = 0;

    const existing = state.slots[slotId];

    if (!state.held) {
      if (!existing) return;
      state.held = { wordId: existing, fromSlot: slotId };
      state.slots[slotId] = null;
      SFX.snip();
      SFX.speakJa(WORDS[existing].kana);
      renderAll();
      return;
    }

    if (slotId === state.held.fromSlot && !existing) {
      cancelHeld();
      return;
    }

    const heldWord = state.held.wordId;
    const fromSlot = state.held.fromSlot;
    if (!isCompatible(heldWord, slotId)) {
      SFX.reject();
      flashSlotReject(slotId);
      return;
    }

    const preSlots = { ...state.slots };
    preSlots[fromSlot] = heldWord;

    if (!existing) {
      state.undoStack.push(preSlots);
      state.slots[slotId] = heldWord;
      state.held = null;
      state.moves += 1;
      onMutationApplied(slotId);
    } else if (isCompatible(existing, fromSlot)) {
      state.undoStack.push(preSlots);
      state.slots[slotId] = heldWord;
      state.slots[fromSlot] = existing;
      state.held = null;
      state.moves += 1;
      onMutationApplied(slotId);
    } else {
      state.undoStack.push(preSlots);
      state.slots[slotId] = heldWord;
      state.held = { wordId: existing, fromSlot: slotId };
      state.moves += 1;
      SFX.snap();
      renderAll();
    }
  }

  function onMutationApplied(touchedSlotId) {
    const act = currentAct();
    const ev = act.evaluate(state.slots);

    const rule = act.rules.find((r) => r.segments.some((s) => s.slot === touchedSlotId));
    if (rule) {
      const sentence = rule.segments.map((seg) => {
        if (seg.text) return seg.text;
        const wid = state.slots[seg.slot];
        return wid ? WORDS[wid].kana : '';
      }).join(' ').trim();
      if (sentence && !rule.segments.some((s) => s.slot && !state.slots[s.slot])) {
        SFX.speakJa(sentence);
      }
    }

    if (ev.easterEgg) {
      state.discoveredEggs.add(ev.easterEgg.id);
      SFX.weird();
      triggerLanternFlicker();
    } else if (ev.canWin) {
      SFX.shatter();
    } else {
      SFX.snap();
    }

    renderAll();
  }

  function flashSlotReject(slotId) {
    const el = document.querySelector(`[data-slot-id="${slotId}"]`);
    if (!el) return;
    el.style.transform = 'translateX(-4px)';
    setTimeout(() => { el.style.transform = 'translateX(4px)'; }, 70);
    setTimeout(() => { el.style.transform = ''; }, 150);
  }

  function flashRuleReject(ruleId) {
    SFX.reject();
    triggerLanternFlicker();
    const plaque = document.querySelector(`[data-rule-id="${ruleId}"]`);
    const conduit = document.querySelector(`[data-conduit-rule="${ruleId}"]`);
    if (plaque) {
      plaque.classList.remove('flash-reject');
      void plaque.offsetWidth;
      plaque.classList.add('flash-reject');
    }
    if (conduit) {
      conduit.classList.add('pulse-reject');
      setTimeout(() => conduit.classList.remove('pulse-reject'), 600);
    }
  }

  // Helper to render framed PC-98 pixel art portrait (ZERO stick-figure SVGs!)
  function portraitHtml(assetName, altText, opts = {}) {
    const fxCls = opts.fx ? ` ${opts.fx}` : '';
    const stampHtml = opts.stamp ? `<div class="portrait-stamp"><span>${escapeHtml(opts.stamp)}</span></div>` : '';
    return `
      <div class="pixel-portrait-frame${fxCls}">
        <img class="pixel-portrait-img" src="assets/${assetName}.jpg" alt="${escapeHtml(altText)}" draggable="false" />
        ${stampHtml}
      </div>
    `;
  }

  function renderChipHtml(wordId, slotId) {
    const w = WORDS[wordId];
    if (!w) return '';
    const showKanji = w.kanji !== w.kana;
    const glossText = showKanji ? `${w.zh} · ${w.kanji}` : w.zh;
    const nudge = state.nudgeWatashi && slotId === 's_ticket' && wordId === 'watashi';
    return `
      <div class="word-chip${nudge ? ' nudge-hint' : ''}" data-word-id="${w.id}" data-type="${w.type}">
        <span class="chip-gloss">${escapeHtml(glossText)}</span>
        <span class="chip-snip-icon" aria-hidden="true">✂</span>
        <span>${escapeHtml(w.kana)}</span>
        ${showKanji ? `<span class="chip-kanji-mini">${escapeHtml(w.kanji)}</span>` : ''}
      </div>
    `;
  }

  function renderSlotContents(slotEl, slotId, accept) {
    const wid = state.slots[slotId];
    slotEl.classList.remove('compatible-target', 'incompatible-dim');

    if (state.held) {
      if (isCompatible(state.held.wordId, slotId)) {
        slotEl.classList.add('compatible-target');
      } else {
        slotEl.classList.add('incompatible-dim');
      }
    }

    if (wid) {
      slotEl.innerHTML = renderChipHtml(wid, slotId);
    } else {
      const tag = accept === 'ANY' ? (slotId === 'pocket_0' ? '票夹 I' : '票夹 II') : `${SLOT_META[accept].label}槽`;
      slotEl.innerHTML = `<span class="slot-empty-tag">${escapeHtml(tag)}</span>`;
    }
  }

  function buildActColumns(act, ev) {
    if (act.id === 1) {
      return [
        {
          id: 'player',
          rule: act.rules[0],
          tag: 'わたし',
          portrait: ev.playerTrapped
            ? portraitHtml('player_trapped', '被锁进箱子的旅人')
            : portraitHtml('player', '手持旧车票的旅人'),
          title: ev.playerTrapped ? '你被锁进箱子里了！' : '旅人（你）',
          sub: ev.hasKey ? '手里已握紧黄铜钥匙' : (ev.playerTrapped ? '按 Z 撤回自救' : '手里攥着一张「わたし」车票'),
          weird: ev.playerTrapped
        },
        {
          id: 'box',
          rule: act.rules[1],
          tag: '失物箱',
          portrait: ev.boxState === 'open'
            ? portraitHtml('box_open', '打开的失物箱与钥匙')
            : portraitHtml('box_locked', '上锁的失物铁箱'),
          title: ev.boxState === 'open' ? '已开启的失物箱' : (ev.boxState === 'ghosted' ? '虚化迷雾箱' : '上锁的失物箱'),
          sub: ev.boxState === 'open' ? '钥匙已到手！' : '点箱子试试拿钥匙',
          clickable: true,
          onClick: () => {
            if (ev.boxState === 'open') {
              SFX.snap();
              setBanner('钥匙已经在你手里了，去推右侧发光的铁门吧。', 'win', '✓ 可通行');
            } else {
              state.nudgeWatashi = true;
              renderAll();
              flashRuleReject('r1_box');
              setBanner('箱盖把你的手弹开了！红光直冲顶部铁牌——里面的钥匙并不属于你。', 'reject', '! 排斥');
            }
          }
        },
        {
          id: 'door',
          rule: null,
          exitHint: ev.canWin ? '钥匙已到手 · 可以推门离开' : '站台出口 · 需要失物箱里的钥匙',
          tag: 'ドア',
          portrait: ev.canWin
            ? portraitHtml('door_open', '已解锁的铁门')
            : portraitHtml('door_locked', '上锁的站台铁门'),
          title: ev.canWin ? '铁门已解锁' : '锁死的站台铁门',
          sub: ev.canWin ? '点击推门进入下一幕' : '需要「かぎ」',
          clickable: true,
          canClear: ev.canWin,
          pill: ev.canWin ? '推门通过 →' : '试推铁门',
          onClick: () => {
            if (ev.canWin) triggerActClear(ev);
            else {
              flashRuleReject('r1_box');
              setBanner('铁门死锁着，你还没有拿到失物箱里的「かぎ」。', 'reject', '! 上锁');
            }
          }
        }
      ];
    }

    if (act.id === 2) {
      const kokoPortrait = ev.cratePos === 'koko' && ev.crateMode === 'mimic_blocking'
        ? portraitHtml('mimic', '活体宝箱怪')
        : (ev.shadowPos === 'koko' && ev.shadowMode === 'statue'
          ? portraitHtml('statue', '石化的黑影雕像')
          : (ev.shadowPos === 'koko'
            ? portraitHtml('shadow', '堵门黑影')
            : (ev.crateMode === 'ghosted'
              ? portraitHtml('fog_station', '空荡的门前月台', { fx: 'fx-calm' })
              : portraitHtml('crate', '普通木箱'))));
      const kokoTitle = ev.cratePos === 'koko' && ev.crateMode === 'mimic_blocking'
        ? '活体宝箱怪（Mimic）！'
        : (ev.shadowPos === 'koko' && ev.shadowMode === 'statue'
          ? '无生命的黑影石雕（あります）'
          : (ev.shadowPos === 'koko'
            ? '堵门黑影（あのひと）'
            : (ev.crateMode === 'ghosted' ? '门前空无一物（木箱已入票夹）' : '普通木箱（已腾出通路）')));
      const kokoSub = ev.shadowPos === 'koko' && ev.shadowMode === 'statue'
        ? '失去生命无法阻拦，可轻松绕行'
        : (ev.canWin ? '门前障碍已清除' : '死死堵在铁门前面');

      const asokoPortrait = ev.cratePos === 'asoko' && ev.crateMode === 'mimic_away'
        ? portraitHtml('mimic', '远处蹦跳的宝箱怪')
        : (ev.shadowPos === 'asoko' && ev.shadowMode === 'statue'
          ? portraitHtml('statue', '远处的静物石像')
          : (ev.shadowPos === 'asoko'
            ? portraitHtml('shadow', '已调离远处的黑影')
            : (ev.crateMode === 'ghosted'
              ? portraitHtml('fog_station', '空荡的远处长椅', { fx: 'fx-calm' })
              : portraitHtml('crate', '远处的木箱'))));
      const asokoTitle = ev.cratePos === 'asoko' && ev.crateMode === 'mimic_away'
        ? '远处蹦跳的宝箱怪'
        : (ev.shadowPos === 'asoko' && ev.shadowMode === 'statue'
          ? '远处的静物石像'
          : (ev.shadowPos === 'asoko'
            ? '已调离远处的黑影'
            : (ev.crateMode === 'ghosted' ? '空荡的长椅（木箱已入票夹）' : '远处的木箱（はこ）')));

      return [
        {
          id: 'shadow',
          rule: act.rules[0],
          tag: 'ここ · 门前近处',
          portrait: kokoPortrait,
          title: kokoTitle,
          sub: kokoSub,
          weird: ev.crateMode === 'mimic_blocking' || ev.shadowMode === 'erratic_fog'
        },
        {
          id: 'crate',
          rule: act.rules[1],
          tag: 'あそこ · 远处长椅',
          portrait: asokoPortrait,
          title: asokoTitle,
          sub: '月台另一端的雨湿长椅',
          weird: ev.crateMode === 'mimic_away'
        },
        {
          id: 'door',
          rule: null,
          exitHint: ev.canWin ? '通路畅通 · 可以推门离开' : '出口 · 门前（ここ）正被堵死',
          tag: 'ドア',
          portrait: ev.canWin
            ? portraitHtml('door_open', '畅通的铁门')
            : portraitHtml('door_locked', '被封堵的铁门'),
          title: ev.canWin ? '通道已畅通' : '被封堵的铁门',
          sub: ev.canWin ? '点击推门进入下一幕' : '近处门前仍被死死堵住',
          clickable: true,
          canClear: ev.canWin,
          pill: ev.canWin ? '推门通过 →' : '试着挤过去',
          onClick: () => {
            if (ev.canWin) triggerActClear(ev);
            else {
              flashRuleReject('r2_living');
              setBanner('过不去！门前（ここ）被活物规则死死占住了。', 'reject', '! 受阻');
            }
          }
        }
      ];
    }

    if (act.id === 3) {
      return [
        {
          id: 'station',
          rule: act.rules[0],
          tag: 'ここ · 雾中月台',
          portrait: ev.stationState === 'manifested'
            ? portraitHtml('train_ready', '神户站与进站电车')
            : (ev.stationState === 'giant_doctor'
              ? portraitHtml('doctor', '化作医生的站台', { stamp: '听诊中' })
              : portraitHtml('fog_station', '浓雾虚空铁轨')),
          title: ev.stationState === 'manifested' ? '神户站 · 月台已显现！' : (ev.stationState === 'giant_doctor' ? '整座月台变成了医生…' : '被浓雾吞没的虚空'),
          sub: ev.stationState === 'manifested' ? '暖黄车灯照亮雨湿铁轨' : '站牌否认着车站的存在',
          weird: ev.stationState === 'giant_doctor'
        },
        {
          id: 'doctor',
          rule: act.rules[1],
          tag: 'あのひと · 闸口拦路者',
          portrait: ev.doctorState === 'human_station'
            ? portraitHtml('human_station', '人体车站')
            : (ev.doctorState === 'shattered'
              ? portraitHtml('doctor_shatter', '碎裂的伪人面具')
              : portraitHtml('doctor', '穿白大褂的拦路者')),
          title: ev.doctorState === 'human_station' ? '【隐藏】人体车站！' : (ev.doctorState === 'shattered' ? '伪人面具已碎裂' : '穿白大褂的拦路者'),
          sub: ev.doctorState === 'human_station' ? '他拉开白袍露出了发光铁轨！点他直接通过！' : (ev.doctorState === 'shattered' ? '身份被证伪，化烟消散' : '以「医者」身份封锁闸口'),
          clickable: ev.doctorState === 'human_station',
          canClear: ev.doctorState === 'human_station',
          weird: ev.doctorState === 'human_station',
          pill: ev.doctorState === 'human_station' ? '钻进人体车站 →' : '',
          onClick: () => {
            if (ev.doctorState === 'human_station') triggerActClear(ev);
          }
        },
        {
          id: 'door',
          rule: null,
          exitHint: ev.canWin ? '可以通行 · 准备进入月台深处' : '闸口 · 需唤回车站并击退拦路者',
          tag: 'かいさつ · 闸口',
          portrait: ev.canWin
            ? portraitHtml('door_open', '敞开的闸口')
            : portraitHtml('door_locked', '紧锁的闸口'),
          title: ev.canWin ? '闸口已畅通' : '无法通过闸口',
          sub: ev.canWin ? '点击进入下一幕' : (!ev.stationManifested ? '车站尚未显现' : '白大褂仍在阻拦'),
          clickable: true,
          canClear: ev.canWin,
          pill: ev.canWin ? '通过闸口 →' : '尝试通过',
          onClick: () => {
            if (ev.canWin) triggerActClear(ev);
            else {
              if (!ev.stationManifested) flashRuleReject('r3_station');
              if (!ev.doctorDebunked) flashRuleReject('r3_doctor');
              setBanner('闸口无法通过，亮起红光的规则正在阻止你。', 'reject', '! 受阻');
            }
          }
        }
      ];
    }

    if (act.id === 4) {
      const watchPortrait = ev.watcherState === 'window_eyes'
        ? portraitHtml('window_eyes', '睁开红眼的死物')
        : (ev.watcherState === 'reversed' || ev.watcherState === 'distracted' || ev.watcherState === 'opened' || ev.watcherState === 'shut'
          ? portraitHtml('fog_station', '视线已退散', { fx: 'fx-calm' })
          : portraitHtml('watcher_eye', '红眼窥视者'));
      const watchTitle = ev.watcherState === 'reversed'
        ? '红眼怪畏缩退散！'
        : (ev.watcherState === 'distracted'
          ? '视线已被引开'
          : (ev.watcherState === 'opened'
            ? '窥视者被“打开”逃走了！'
            : (ev.watcherState === 'shut'
              ? '窥视者已被“合上”封印'
              : (ev.watcherState === 'window_eyes'
                ? '死物睁开了血红眼睛！'
                : '红眼窥视者'))));
      const watchSub = ev.watcherThreat ? '死死锁住你的行动' : '不再构成威胁';

      const winPortrait = ev.watcherState === 'window_eyes'
        ? portraitHtml('window_eyes', '长满红眼的售票窗')
        : (ev.selfShut
          ? portraitHtml('player_trapped', '把自己关进了黑盒')
          : portraitHtml('window_open', '雨夜售票窗'));
      const winTitle = ev.selfShut ? '你把自己“关”起来了！' : (ev.watcherState === 'window_eyes' ? '长满眼睛的售票窗' : '破旧售票窗');
      const winSub = ev.selfShut ? '按 Z 撤回重来' : '窗外是冰冷的深夜浓雾';

      return [
        {
          id: 'watcher',
          rule: act.rules[0],
          tag: 'しせん · 窥视',
          portrait: watchPortrait,
          title: watchTitle,
          sub: watchSub,
          weird: ev.watcherState === 'window_eyes' || ev.watcherState === 'opened' || ev.watcherState === 'erratic'
        },
        {
          id: 'window',
          rule: act.rules[1],
          tag: 'まど · 窗户',
          portrait: winPortrait,
          title: winTitle,
          sub: winSub,
          weird: ev.selfShut || ev.watcherState === 'window_eyes'
        },
        {
          id: 'door',
          rule: act.rules[2],
          tag: 'ドア · 车厢入口',
          portrait: ev.doorOpened
            ? portraitHtml('door_open', '敞开的车厢铁门')
            : portraitHtml('door_locked', '紧闭的车厢铁门'),
          title: ev.canWin ? '车厢门已敞开！' : (ev.doorOpened ? '门开了，但动弹不得' : '紧闭的车厢铁门'),
          sub: ev.canWin ? '点击登上末班车厢' : (ev.doorOpened ? '背后视线仍锁着你' : '规则正将铁门死死关闭'),
          clickable: true,
          canClear: ev.canWin,
          pill: ev.canWin ? '踏入车厢 →' : '试推车门',
          onClick: () => {
            if (ev.canWin) triggerActClear(ev);
            else {
              if (!ev.doorOpened) flashRuleReject('r4_door');
              if (ev.watcherThreat) flashRuleReject('r4_watch');
              if (ev.selfShut) flashRuleReject('r4_win');
              setBanner(ev.doorOpened ? '门虽已开，背后那道红眼视线仍把你钉在原地！' : '车厢铁门死死紧闭，黑暗里的视线也在锁着你。', 'reject', '! 受阻');
            }
          }
        }
      ];
    }

    // Act 5 (伍 — Grand Finale)
    return [
      {
        id: 'clock',
        rule: act.rules[0],
        tag: 'とけい · 车厢挂钟',
        portrait: ev.clockState === 'dawn'
          ? portraitHtml('clock_dawn', '金色黎明穿透神户站')
          : (ev.clockState === 'now_train'
            ? portraitHtml('train_ready', '此刻即是电车')
            : portraitHtml('clock_night', '停在午夜零时的挂钟')),
        title: ev.clockState === 'dawn' ? '晨光刺破神户浓雾！' : (ev.clockState === 'now_train' ? '此刻即是电车本身…' : '永冻的午夜 00:00'),
        sub: ev.clockState === 'dawn' ? '铁轨视野已清晰' : '只要还是黑夜就无法出站',
        weird: ev.clockState === 'now_train'
      },
      {
        id: 'ticket',
        rule: act.rules[1],
        tag: 'きっぷ · 查票口',
        portrait: ev.ticketState === 'evader'
          ? portraitHtml('ticket_valid', '无效车票', { fx: 'fx-denied', stamp: '✕ 逃票警报' })
          : (ev.ticketState === 'soul_sold'
            ? portraitHtml('player_trapped', '灵魂归属车长', { stamp: '永久乘务' })
            : portraitHtml('ticket_valid', '昭和硬券车票')),
        title: ev.ticketState === 'evader'
          ? '警告：被判定为逃票者！'
          : (ev.ticketState === 'soul_sold'
            ? '灵魂已签给无面车长！'
            : (ev.ticketState === 'guard_debunked'
              ? '无面车长被反杀证伪！'
              : '检票规矩正常')),
        sub: ev.ticketState === 'evader' ? '车票归属被判定无效' : '检票规矩正在生效',
        weird: ev.ticketState === 'evader' || ev.ticketState === 'soul_sold'
      },
      {
        id: 'train',
        rule: act.rules[2],
        tag: 'でんしゃ · 末班电车',
        portrait: ev.canWin
          ? portraitHtml('train_ready', '准备发车的昭和末班电车')
          : (ev.trainState === 'self_stopped'
            ? portraitHtml('player_trapped', '被定身在原地', { stamp: '定身' })
            : portraitHtml('train_ready', '紧急制动锁死的电车', { fx: 'fx-braked', stamp: '制动锁死' })),
        title: ev.canWin
          ? (ev.trainState === 'ram_guard' ? '电车撞飞车长 · 即将发车！' : '末班电车已启动！')
          : (ev.trainState === 'self_stopped' ? '你自己被定身了！' : '紧急制动锁死'),
        sub: ev.canWin ? '点击发车，逃离雾之神户站' : '列车被死死困在午夜月台',
        clickable: true,
        canClear: ev.canWin,
        weird: ev.trainState === 'self_stopped' || ev.trainState === 'pocketed',
        pill: ev.canWin ? '启动发车 · 逃离神户 →' : '尝试发车',
        onClick: () => {
          if (ev.canWin) triggerActClear(ev);
          else {
            if (!ev.dawnArrived) flashRuleReject('r5_clock');
            if (ev.fareEvader) flashRuleReject('r5_ticket');
            if (ev.trainBlocked) flashRuleReject('r5_train');
            setBanner('列车无法启动！亮起红光的铁律仍在压制着发车。', 'reject', '! 锁死');
          }
        }
      }
    ];
  }

  function renderStageGrid(act, ev) {
    const grid = $('stageGrid');
    const cols = buildActColumns(act, ev);

    grid.innerHTML = cols.map((c) => {
      let topHtml = '';
      let conduitCls = 'col-conduit no-rule';
      let conduitAttr = '';

      if (c.rule) {
        const r = c.rule;
        const complete = r.segments.every((seg) => !seg.slot || Boolean(state.slots[seg.slot]));
        const segsHtml = r.segments.map((seg) => {
          if (seg.text) {
            const fw = seg.fixedId ? FIXED_WORDS[seg.fixedId] : null;
            if (fw) {
              return `<span class="fixed-word" data-fixed-id="${seg.fixedId}">${escapeHtml(seg.text)}<span class="fixed-gloss">${escapeHtml(fw.gloss)}</span></span>`;
            }
            return `<span class="fixed-text">${escapeHtml(seg.text)}</span>`;
          }
          return `<div class="word-slot" data-slot-id="${seg.slot}" data-accept="${seg.accept}"></div>`;
        }).join('');

        topHtml = `
          <div class="rule-plaque${complete ? '' : ' inactive'}${ev.canWin && complete ? ' flash-good' : ''}" data-rule-id="${r.id}">
            <div class="rule-label">
              <span>${escapeHtml(r.label)}</span>
              <button type="button" class="rule-speak-btn" data-speak-rule="${r.id}" title="听整句日语">♪ 聴く</button>
            </div>
            <div class="rule-sentence">${segsHtml}</div>
          </div>
        `;
        conduitCls = `col-conduit${complete ? '' : ' broken'}${ev.canWin && complete ? ' good' : ''}`;
        conduitAttr = `data-conduit-rule="${r.id}"`;
      } else {
        topHtml = `
          <div class="exit-header-card${ev.canWin ? ' ready' : ''}">
            ${escapeHtml(c.exitHint || '出口')}
          </div>
        `;
        conduitCls = `col-conduit no-rule${ev.canWin ? ' good' : ''}`;
      }

      return `
        <div class="stage-col">
          <div class="col-rule-wrap">${topHtml}</div>
          <div class="${conduitCls}" ${conduitAttr}><div class="conduit-line"></div></div>
          <div class="zone-cell${c.clickable ? ' clickable' : ''}${c.canClear ? ' can-clear' : ''}${c.weird ? ' weird-state' : ''}" data-entity-id="${c.id}">
            <span class="zone-tag">${escapeHtml(c.tag)}</span>
            ${c.portrait}
            <div class="entity-title">${escapeHtml(c.title)}</div>
            <div class="entity-sub">${escapeHtml(c.sub)}</div>
            ${c.pill ? `<div class="action-pill">${escapeHtml(c.pill)}</div>` : ''}
          </div>
        </div>
      `;
    }).join('');

    grid.querySelectorAll('.word-slot').forEach((slotEl) => {
      renderSlotContents(slotEl, slotEl.dataset.slotId, slotEl.dataset.accept);
      wireSlotInteractions(slotEl);
    });

    grid.querySelectorAll('.fixed-word').forEach((fwEl) => {
      wireFixedWordInteractions(fwEl);
    });

    grid.querySelectorAll('[data-speak-rule]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const r = act.rules.find((x) => x.id === btn.dataset.speakRule);
        if (!r) return;
        const txt = r.segments.map((seg) => seg.text || (state.slots[seg.slot] ? WORDS[state.slots[seg.slot]].kana : '')).join(' ');
        SFX.speakJa(txt);
      });
    });

    cols.forEach((c) => {
      if (c.clickable && c.onClick) {
        const el = grid.querySelector(`[data-entity-id="${c.id}"]`);
        if (el) el.addEventListener('click', c.onClick);
      }
    });
  }

  function renderDock() {
    ['pocket_0', 'pocket_1'].forEach((pid) => {
      const el = document.querySelector(`[data-slot-id="${pid}"]`);
      if (el) {
        renderSlotContents(el, pid, 'ANY');
        wireSlotInteractions(el);
      }
    });

    const tray = $('heldIndicator');
    const val = $('heldValue');
    const cChip = $('cursorChip');
    if (state.held) {
      const w = WORDS[state.held.wordId];
      tray.classList.add('holding');
      val.textContent = `「${w.kana}」(${SLOT_META[w.type].label})`;
      cChip.innerHTML = `${PIXEL_SCISSORS_SVG}${renderChipHtml(state.held.wordId, '')}`;
      if (state.pointerX || state.pointerY) {
        cChip.style.left = `${state.pointerX}px`;
        cChip.style.top = `${state.pointerY}px`;
      }
      cChip.classList.add('active');
    } else {
      tray.classList.remove('holding');
      val.textContent = '空 · 点词牌剪下';
      cChip.classList.remove('active');
      cChip.innerHTML = '';
    }

    $('undoBtn').disabled = state.undoStack.length === 0 && !state.held;
  }

  function setBanner(msg, mode = 'normal', tagText = '') {
    const banner = $('stageBanner');
    const tag = $('bannerTag');
    if (!banner) return;
    banner.classList.remove('is-egg', 'is-win', 'is-reject', 'is-hint', 'pop-in');
    if (mode === 'egg') banner.classList.add('is-egg');
    else if (mode === 'win') banner.classList.add('is-win');
    else if (mode === 'reject') banner.classList.add('is-reject');
    else if (mode === 'hint') banner.classList.add('is-hint');

    if (tag) {
      tag.textContent = tagText;
      tag.classList.toggle('visible', Boolean(tagText));
    }
    $('feedbackText').textContent = msg;
    void banner.offsetWidth;
    banner.classList.add('pop-in');
  }

  function renderAll() {
    const act = currentAct();
    const ev = act.evaluate(state.slots);

    document.querySelectorAll('.act-tab').forEach((tab) => {
      const id = Number(tab.dataset.act);
      tab.classList.toggle('active', id === act.id);
      tab.classList.toggle('cleared', state.clearedActs.has(id));
      const dot = tab.querySelector('.clear-dot');
      if (dot) dot.textContent = state.clearedActs.has(id) ? '✓' : '';
    });

    const goals = ev.objectives || [{ label: act.goalWhisper, done: ev.canWin }];
    $('goalChecklist').innerHTML = goals.map((g) => {
      const cls = g.done ? ' is-done' : (g.ready ? ' is-ready' : '');
      const icon = g.done ? '✓' : (g.ready ? '→' : '○');
      return `<span class="goal-pill${cls}"><span class="gp-icon">${icon}</span>${escapeHtml(g.label)}</span>`;
    }).join('');
    $('eggCounter').textContent = `✦ ${state.discoveredEggs.size}/${TOTAL_EASTER_EGGS}`;
    $('stepCount').textContent = `${state.moves}步`;

    if (ev.easterEgg) {
      setBanner(ev.narrative, 'egg', '✦ 异变');
    } else if (ev.canWin) {
      setBanner(ev.narrative, 'win', '✓ 可通过');
    } else {
      setBanner(ev.narrative, 'normal', '');
    }

    renderStageGrid(act, ev);
    renderDock();
    syncLanternVisuals();
  }

  function triggerActClear(ev) {
    const act = currentAct();
    state.clearedActs.add(act.id);
    state.pinnedLantern = false;
    SFX.clear();

    $('clearBadge').textContent = act.code;
    $('clearTitle').textContent = act.id === ACTS.length ? '全 5 幕逃离成功！' : `第 ${act.code} 幕 · 破局`;
    $('clearReason').textContent = ev.winReason;

    const vList = $('vocabReviewList');
    vList.innerHTML = act.vocabReview.map((wid) => {
      const w = WORDS[wid];
      const kanjiPart = w.kanji !== w.kana ? `(${w.kanji})` : '';
      return `
        <button type="button" class="vocab-pill" data-speak-word="${w.id}">
          <span class="vp-kana">${escapeHtml(w.kana)}</span>
          <span>${escapeHtml(w.zh)}${escapeHtml(kanjiPart)}</span>
          <span class="vp-lesson">${w.lesson}</span>
        </button>
      `;
    }).join('');
    vList.querySelectorAll('[data-speak-word]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const w = WORDS[btn.dataset.speakWord];
        if (w) SFX.speakJa(w.kana);
      });
    });

    $('nextActBtn').textContent = state.actIdx < ACTS.length - 1
      ? `进入第 ${ACTS[state.actIdx + 1].code} 幕 →`
      : '回到第 壱 幕重玩';

    $('clearOverlay').classList.add('open');
    renderAll();
  }

  // ================= SLOT & FIXED-WORD INTERACTIONS =================
  function wireSlotInteractions(slotEl) {
    const slotId = slotEl.dataset.slotId;
    let didLongPress = false;

    slotEl.oncontextmenu = (e) => {
      e.preventDefault();
      peekChipInSlot(slotEl);
    };

    slotEl.onpointerdown = (e) => {
      state.pointerX = e.clientX;
      state.pointerY = e.clientY;
      state.hasPointerMoved = true;
      if (e.button === 2) return;
      didLongPress = false;
      clearLongPress();

      if (!state.held && state.slots[slotId]) {
        state.longPressTimer = setTimeout(() => {
          didLongPress = true;
          peekChipInSlot(slotEl);
        }, 350);

        state.dragState = {
          wordId: state.slots[slotId],
          fromSlot: slotId,
          startX: e.clientX,
          startY: e.clientY,
          dragging: false
        };
      }
    };

    slotEl.onpointerup = (e) => {
      state.pointerX = e.clientX;
      state.pointerY = e.clientY;
      state.hasPointerMoved = true;
      clearLongPress();
      if (e.button === 2 || didLongPress) {
        state.dragState = null;
        return;
      }
      if (state.dragState && state.dragState.dragging) {
        return;
      }
      state.dragState = null;
      handleSlotClick(slotId);
    };

    slotEl.onpointerleave = () => clearLongPress();
  }

  function wireFixedWordInteractions(fwEl) {
    const fid = fwEl.dataset.fixedId;
    const fw = fid ? FIXED_WORDS[fid] : null;
    if (!fw) return;

    const triggerPeek = () => {
      SFX.lantern();
      SFX.speakJa(fw.kana);
      fwEl.classList.add('peeking');
      setTimeout(() => fwEl.classList.remove('peeking'), 1600);
    };

    fwEl.oncontextmenu = (e) => {
      e.preventDefault();
      triggerPeek();
    };

    fwEl.onpointerdown = (e) => {
      if (e.button === 2) return;
      clearLongPress();
      state.longPressTimer = setTimeout(triggerPeek, 350);
    };

    fwEl.onpointerup = () => clearLongPress();
    fwEl.onpointerleave = () => clearLongPress();
  }

  function peekChipInSlot(slotEl) {
    const chip = slotEl.querySelector('.word-chip');
    if (!chip) return;
    const wid = chip.dataset.wordId;
    SFX.lantern();
    if (wid && WORDS[wid]) SFX.speakJa(WORDS[wid].kana);
    chip.classList.add('peeking');
    setTimeout(() => chip.classList.remove('peeking'), 1600);
  }

  document.addEventListener('pointermove', (e) => {
    state.pointerX = e.clientX;
    state.pointerY = e.clientY;
    state.hasPointerMoved = true;

    syncLanternVisuals();

    const cChip = $('cursorChip');
    if (state.held) {
      cChip.style.left = `${e.clientX}px`;
      cChip.style.top = `${e.clientY}px`;
    }
    if (state.dragState && !state.dragState.dragging && !state.held) {
      const dist = Math.hypot(e.clientX - state.dragState.startX, e.clientY - state.dragState.startY);
      if (dist > 8) {
        clearLongPress();
        state.dragState.dragging = true;
        if (state.pinnedLantern) state.pinnedLantern = false;
        const { wordId, fromSlot } = state.dragState;
        state.held = { wordId, fromSlot };
        state.slots[fromSlot] = null;
        SFX.snip();
        SFX.speakJa(WORDS[wordId].kana);
        renderAll();
        cChip.style.left = `${e.clientX}px`;
        cChip.style.top = `${e.clientY}px`;
      }
    }
  });

  document.addEventListener('pointerup', (e) => {
    if (state.dragState && state.dragState.dragging) {
      state.dragState = null;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const targetSlot = el ? el.closest('.word-slot') : null;
      if (targetSlot) {
        handleSlotClick(targetSlot.dataset.slotId);
      } else {
        cancelHeld();
      }
    } else {
      state.dragState = null;
    }
  });

  // ================= GLOBAL CONTROLS =================
  document.querySelectorAll('.act-tab').forEach((tab) => {
    tab.addEventListener('click', () => loadAct(Number(tab.dataset.act) - 1));
  });

  $('hintBtn').addEventListener('click', () => {
    const hints = currentAct().hints || [];
    if (!hints.length) return;
    state.hintLevel = state.hintLevel < hints.length ? state.hintLevel + 1 : 1;
    SFX.lantern();
    setBanner(hints[state.hintLevel - 1], 'hint', `💡 灵感 ${state.hintLevel}/${hints.length}`);
  });

  $('undoBtn').addEventListener('click', undo);
  $('resetBtn').addEventListener('click', () => {
    SFX.undo();
    loadAct(state.actIdx);
  });

  $('modeToggleBtn').addEventListener('click', () => {
    state.fogMode = !state.fogMode;
    document.body.classList.toggle('fog-only', state.fogMode);
    const btn = $('modeToggleBtn');
    btn.classList.toggle('fog-mode', state.fogMode);
    btn.innerHTML = `<span class="icon-glyph">${state.fogMode ? '霧' : '灯'}</span>`;
  });

  $('muteBtn').addEventListener('click', () => {
    const m = SFX.toggleMute();
    $('muteBtn').style.opacity = m ? '0.45' : '1';
  });

  $('lanternBtn').addEventListener('click', () => {
    state.pinnedLantern = !state.pinnedLantern;
    if (state.pinnedLantern) SFX.lantern();
    syncLanternVisuals();
  });

  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !e.repeat) {
      e.preventDefault();
      state.spaceLantern = true;
      SFX.lantern();
      syncLanternVisuals();
    } else if ((e.key === 'z' || e.key === 'Z') && !e.ctrlKey && !e.metaKey) {
      undo();
    } else if ((e.key === 'z' || e.key === 'Z') && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      undo();
    } else if (e.key === 'r' || e.key === 'R') {
      SFX.undo();
      loadAct(state.actIdx);
    } else if (e.key === 'Escape') {
      if (state.pinnedLantern) {
        state.pinnedLantern = false;
        syncLanternVisuals();
      } else {
        cancelHeld();
      }
    }
  });

  document.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      state.spaceLantern = false;
      syncLanternVisuals();
    }
  });

  $('replayActBtn').addEventListener('click', () => {
    $('clearOverlay').classList.remove('open');
  });

  $('nextActBtn').addEventListener('click', () => {
    const next = state.actIdx < ACTS.length - 1 ? state.actIdx + 1 : 0;
    loadAct(next);
  });

  loadAct(0);
})();
