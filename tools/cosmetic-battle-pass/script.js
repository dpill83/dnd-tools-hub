// D&D Cosmetic Battle Pass – main app (plan §§2–13)

(function () {
    'use strict';

    const SCHEMA_VERSION = '1.0.0';
    const STORAGE_KEY = 'dnd-cosmetic-battle-pass';
    const SOUND_STORAGE_KEY = 'dnd-cosmetic-battle-pass-sound';

    const GEAR_TYPES = ['Breastplate', 'Shield', 'Mace', 'Boots', 'Pants', 'Cloak', 'Belt', 'Gloves', 'Helm', 'Accent', 'None'];
    const LOADOUT_TIERS = ['T0', 'T1', 'T2', 'T3'];

    const TIER_NAMES = { 0: 'Subtle', 1: 'Noticeable', 2: 'Ornate', 3: 'Signature' };

    function tierToIndex(tier) {
        if (tier == null || tier === '') return 0;
        const s = String(tier).toUpperCase();
        if (s === 'T0') return 0;
        if (s === 'T1') return 1;
        if (s === 'T2') return 2;
        if (s === 'T3') return 3;
        const n = parseInt(s.replace(/^T/, ''), 10);
        return isNaN(n) || n < 0 ? 0 : Math.min(3, n);
    }

    function getTierName(tier) {
        return TIER_NAMES[tierToIndex(tier)] || TIER_NAMES[0];
    }


    function getEffectiveTier(slot, index) {
        if (state.look?.slotTierOverride?.[index]) return slot.tier || 'T0';
        return state.look?.globalTier ?? 'T0';
    }

    function getMaterialIconSvg(material) {
        const icons = {
            Cotton: '<rect x="4" y="4" width="16" height="16" fill="none" stroke="currentColor"/>',
            Wool: '<path d="M4 8 Q12 4, 20 8 Q12 12, 4 8 M4 16 Q12 12, 20 16 Q12 20, 4 16" stroke="currentColor" fill="none"/>',
            Lace: '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor"/><path d="M12 4 Q16 8, 12 12 Q8 16, 12 20" stroke="currentColor" fill="none"/>',
            Leather: '<rect x="4" y="4" width="16" height="16" rx="2" fill="none" stroke="currentColor"/><path d="M8 8 L10 10 M14 14 L16 16" stroke="currentColor"/>',
            Silk: '<path d="M4 12 Q8 6 12 12 Q16 18 20 12 M4 14 Q8 8 12 14 Q16 20 20 14" stroke="currentColor" fill="none" stroke-width="1.5"/>'
        };
        const path = icons[material] || icons.Leather;
        return `<svg class="bp-mat-icon" viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
    }

    function getTierIconSvg(tierIndex) {
        const shield = 'M12 2 L20 6 L20 14 L12 22 L4 14 L4 6 Z';
        const icons = {
            0: `<path d="${shield}" fill="none" stroke="currentColor" stroke-width="1.5"/>`,
            1: `<path d="${shield}" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 8 L12 16 M9 11 L15 11" stroke="currentColor" stroke-width="1"/>`,
            2: `<path d="${shield}" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 8 L12 16 M9 11 L15 11 M8 6 L16 6 M8 18 L16 18" stroke="currentColor" stroke-width="1"/>`,
            3: `<path d="${shield}" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 8 L12 16 M9 11 L15 11 M8 6 L16 6 M8 18 L16 18 M6 10 L6 14 M18 10 L18 14" stroke="currentColor" stroke-width="1"/><circle cx="12" cy="12" r="2" fill="none" stroke="currentColor"/>`
        };
        const path = icons[Math.min(3, Math.max(0, tierIndex))] || icons[0];
        return `<svg class="bp-tier-icon" viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
    }


    function getCurrentTierMaterial() {
        const xp = state.currentXp + state.passXp;
        const level = getLevelFromXp(xp);
        const theme = getThemeForLevelTier(level, 0);
        return theme || 'Leather';
    }

    function getLoadoutDefaults() {
        const mat = getCurrentTierMaterial();
        return [
            { gearType: 'Breastplate', material: mat, tier: 'T0' },
            { gearType: 'Shield', material: mat, tier: 'T0' },
            { gearType: 'Mace', material: mat, tier: 'T0' },
            { gearType: 'Accent', material: mat, tier: 'T0' }
        ];
    }


    const NARRATIVE_TEMPLATES = {
        0: '[Theme] adds the first touch of durability and character.',
        1: '[Theme] reinforces your look and ties your gear together.',
        2: '[Theme] deepens the integration and adds subtle [effect].',
        3: '[Theme] completes the matched set with an elegant relic feel.',
        4: '[Theme] completes the matched set with legendary brilliance.'
    };

    const PREDEFINED_GEAR = [
        'Longsword', 'Shortsword', 'Greatsword', 'Dagger', 'Warhammer', 'Mace', 'Quarterstaff', 'Shortbow', 'Longbow', 'Crossbow, light', 'Crossbow, heavy',
        'Leather armor', 'Studded leather', 'Chain shirt', 'Scale mail', 'Breastplate', 'Half plate', 'Ring mail', 'Chain mail', 'Splint', 'Plate',
        'Shield', 'Holy symbol', 'Spellcasting focus', 'Explorer\'s pack', 'Dungeoneer\'s pack', 'Scholar\'s pack', 'Priest\'s pack',
        'Rope, hempen', 'Rope, silk', 'Thieves\' tools', 'Healer\'s kit', 'Climbing kit', 'Disguise kit'
    ];

    // Deterministic hash (plan §8)
    function hashSeed(str) {
        let h = 0;
        for (let i = 0; i < str.length; i++) h = ((h << 5) - h) + str.charCodeAt(i) | 0;
        return Math.abs(h);
    }

    function deterministicIndex(seed, length) {
        return length <= 0 ? 0 : (seed % length + length) % length;
    }

    function resolveImageUrl(url) {
        if (!url) return '';
        if (url.startsWith('data:') || url.startsWith('http://') || url.startsWith('https://')) return url;
        if (url.startsWith('/')) return window.location.origin + url;
        return url;
    }

    /** The fixed reference portrait every generation edits from. Never replaced by a generated image. */
    function getPortraitSrc() {
        const c = state.character || {};
        if (c.referencePortraitDataUrl && c.referencePortraitDataUrl.startsWith('data:')) return c.referencePortraitDataUrl;
        if (c.referencePortraitUrl) return c.referencePortraitUrl;
        return '';
    }

    /** The portrait shown on the character card: the chosen display portrait, else the reference. */
    function getDisplayPortraitSrc() {
        const c = state.character || {};
        if (c.portraitDataUrl && c.portraitDataUrl.startsWith('data:')) return c.portraitDataUrl;
        if (c.portraitUrl) return c.portraitUrl;
        return getPortraitSrc();
    }

    function getPortraitDescription() {
        if (getPortraitSrc()) return 'Reference: the provided portrait image.';
        const cls = (state.character && state.character.class) ? state.character.class : 'adventurer';
        const artStyle = (state.character && state.character.artStyle) ? state.character.artStyle : 'epic high-fantasy';
        return `Fantasy ${cls} adventurer in starting gear, ${artStyle} D&D art style.`;
    }

    function getFinalPrompt() {
        const base = buildLookPrompt();
        if (!base) return null;
        const consistency = (state.character && state.character.consistencyPrompt && state.character.consistencyPrompt.trim())
            ? ' ' + state.character.consistencyPrompt.trim() + '.'
            : '';
        return getPortraitDescription() + ' Exact same face, pose, lighting, art style.' + consistency + ' ' + base;
    }

    function getPortraitAsBase64() {
        const src = getPortraitSrc();
        if (!src) return Promise.resolve(null);
        if (src.startsWith('data:')) return Promise.resolve(src);
        const url = resolveImageUrl(src);
        if (!url) return Promise.resolve(null);
        return fetch(url)
            .then(r => r.ok ? r.blob() : Promise.reject(new Error('Fetch failed')))
            .then(blob => new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(new Error('Read failed'));
                reader.readAsDataURL(blob);
            }))
            .catch(() => null);
    }

    // --- State ---
    let state = {
        schemaVersion: SCHEMA_VERSION,
        character: {
            name: '',
            class: '',
            artStyle: 'epic high-fantasy',
            motif: '',
            consistencyPrompt: '',
            portraitDataUrl: '',
            portraitUrl: '',
            referencePortraitDataUrl: '',
            referencePortraitUrl: '',
            gearPool: []
        },
        currentXp: 0,
        xpLog: [],
        passXp: 0,
        reseedCounter: 0,
        subTiers: [],
        gallery: [],
        soundEnabled: false,
        look: { slots: [] },
        catalog: { customGear: [] }
    };

    // A clean character for applying saves over, so nothing from the current one
    // (such as its reference portrait) leaks into an imported backup.
    const DEFAULT_CHARACTER_JSON = JSON.stringify(state.character);

    function todayIso() {
        const d = new Date();
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }

    function xpLogEntryId() {
        return 'x' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    }

    function normalizeXpLog(list) {
        if (!Array.isArray(list)) return [];
        return list
            .map(e => ({
                id: e && e.id ? String(e.id) : xpLogEntryId(),
                kind: e && e.kind === 'start' ? 'start' : 'adventure',
                date: e && /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? e.date : todayIso(),
                xp: Math.max(0, parseInt(e && e.xp, 10) || 0),
                name: e && typeof e.name === 'string' ? e.name.slice(0, 80) : '',
                note: e && typeof e.note === 'string' ? e.note.slice(0, 200) : ''
            }))
            .filter(e => e.xp > 0);
    }

    function sumXpLog() {
        return (state.xpLog || []).reduce((t, e) => t + e.xp, 0);
    }

    /** Copy a parsed save (from localStorage or an imported backup) into state. Returns false if it isn't one. */
    function applySavedState(parsed) {
        if (!parsed || parsed.schemaVersion !== SCHEMA_VERSION) return false;
        state.character = { ...JSON.parse(DEFAULT_CHARACTER_JSON), ...parsed.character };
        state.currentXp = Math.max(0, parseInt(parsed.currentXp, 10) || 0);
        state.passXp = Math.max(0, parseInt(parsed.passXp, 10) || 0);
        state.reseedCounter = parseInt(parsed.reseedCounter, 10) || 0;
        state.subTiers = Array.isArray(parsed.subTiers) ? parsed.subTiers : [];
        state.gallery = Array.isArray(parsed.gallery) ? parsed.gallery.map((e, i) => ({ ...e, id: e.id || 'g' + Date.now() + '-' + i + '-' + Math.random().toString(36).slice(2, 8) })) : [];
        state.xpLog = normalizeXpLog(parsed.xpLog);
        if (parsed.look && Array.isArray(parsed.look.slots) && parsed.look.slots.length === 4) {
            state.look = {
                slots: parsed.look.slots,
                globalTier: parsed.look.globalTier || 'T0',
                slotTierOverride: Array.isArray(parsed.look.slotTierOverride) ? parsed.look.slotTierOverride : [false, false, false, false]
            };
        } else {
            state.look = { slots: getLoadoutDefaults().map(s => ({ ...s })), globalTier: 'T0', slotTierOverride: [false, false, false, false] };
        }
        if (parsed.catalog && Array.isArray(parsed.catalog.customGear)) {
            state.catalog = { customGear: parsed.catalog.customGear };
        }
        migrateState();
        return true;
    }

    /** Bring saves from before the reference portrait and XP log up to date. */
    function migrateState() {
        const c = state.character;
        // Saves made before the reference portrait existed: the portrait they had becomes the reference.
        // The card then shows the reference, so the display copy is cleared rather than stored twice.
        if (!c.referencePortraitDataUrl && !c.referencePortraitUrl && !c.referenceMigrated) {
            if (c.portraitDataUrl && c.portraitDataUrl.startsWith('data:')) c.referencePortraitDataUrl = c.portraitDataUrl;
            else if (c.portraitUrl) c.referencePortraitUrl = c.portraitUrl;
            c.portraitDataUrl = '';
            c.portraitUrl = '';
        }
        c.referenceMigrated = true;
        // Saves made before the XP log: their total becomes the starting entry.
        if (state.xpLog.length === 0 && state.currentXp > 0) {
            state.xpLog = [{ id: xpLogEntryId(), kind: 'start', date: todayIso(), xp: state.currentXp, name: '', note: '' }];
        }
        state.currentXp = sumXpLog();
    }

    function loadState() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) applySavedState(JSON.parse(raw));
            const soundRaw = localStorage.getItem(SOUND_STORAGE_KEY);
            state.soundEnabled = soundRaw === 'true';
        } catch (_) {}
        if (!state.look || !Array.isArray(state.look.slots) || state.look.slots.length !== 4) {
            state.look = { slots: getLoadoutDefaults().map(s => ({ ...s })), globalTier: 'T0', slotTierOverride: [false, false, false, false] };
        }
        if (!state.look.globalTier) state.look.globalTier = 'T0';
        if (!Array.isArray(state.look.slotTierOverride) || state.look.slotTierOverride.length !== 4) {
            state.look.slotTierOverride = [false, false, false, false];
        }
        if (!state.catalog || !Array.isArray(state.catalog.customGear)) {
            state.catalog = { customGear: [] };
        }
    }

    function getSaveData() {
        return {
            schemaVersion: SCHEMA_VERSION,
            character: state.character,
            currentXp: state.currentXp,
            passXp: state.passXp,
            xpLog: state.xpLog,
            reseedCounter: state.reseedCounter,
            subTiers: state.subTiers,
            gallery: state.gallery,
            look: state.look,
            catalog: state.catalog
        };
    }

    let saveWarningShown = false;
    function saveState() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(getSaveData()));
            saveWarningShown = false;
        } catch (e) {
            // Usually the browser's storage is full. Say so once instead of silently losing changes.
            console.error('Battle pass save failed', e);
            if (!saveWarningShown) {
                saveWarningShown = true;
                alert('Could not save your changes: this browser\'s storage for the site may be full. Export a backup from Settings, then delete some gallery images or replace the reference portrait with a smaller image.');
            }
        }
    }

    const { getLevelFromXp, getAllUnlockedSubTiers, getSubTierThresholds, getThemeForLevelTier, THEME_NAMES, THEMES } = window.BattlePassData;

    /** Materials available in Loadout for current XP level (themes for levels 1 through level). */
    function getTotalXp() {
        return state.currentXp + state.passXp;
    }

    function getLoadoutMaterials(xpOverride) {
        const xp = xpOverride != null ? xpOverride : getTotalXp();
        const level = Math.min(20, Math.max(1, getLevelFromXp(xp)));
        return THEME_NAMES.slice(0, level);
    }

    function getMaxUnlockedTierIndex(xpOverride) {
        const xp = xpOverride != null ? xpOverride : getTotalXp();
        const level = getLevelFromXp(xp);
        const thresholds = getSubTierThresholds(level);
        if (!thresholds.length) return 0;
        let max = 0;
        for (const t of thresholds) {
            if (t.tier <= 3 && xp >= t.xp) max = Math.max(max, t.tier);
        }
        return max;
    }

    /** Max tier (0–3) allowed for a given material. Earlier materials (e.g. Lace when current is Leather) get all 4 tiers. */
    function getMaxUnlockedTierIndexForMaterial(material, xpOverride) {
        const mat = (material || '').trim() || 'Leather';
        const xp = xpOverride != null ? xpOverride : getTotalXp();
        const level = getLevelFromXp(xp);
        const currentTheme = getThemeForLevelTier(level, 0);
        const currentThemeIndex = THEME_NAMES.indexOf(currentTheme);
        const materialIndex = THEME_NAMES.indexOf(mat);
        if (materialIndex < 0) return 3;
        if (materialIndex < currentThemeIndex) return 3;
        if (materialIndex === currentThemeIndex) return getMaxUnlockedTierIndex(xp);
        return 0;
    }

    function ensureUnlocks(options) {
        options = options || {};
        const xp = state.currentXp + state.passXp;
        const unlocked = getAllUnlockedSubTiers(xp);
        const nextMeta = unlocked._nextUnlock;
        const list = unlocked.filter(x => !x._nextUnlock);
        const userPool = state.character.gearPool || [];
        const pool = userPool.length >= 2 ? userPool : GEAR_TYPES.filter(g => g !== 'None').slice(0, 6).map((label, i) => ({ id: 'default-' + i, label, custom: false }));
        const name = (state.character.name || '').trim() || 'Character';
        const reseed = String(state.reseedCounter);

        let newlyAdded = 0;
        for (const u of list) {
            if (state.subTiers.some(s => s.level === u.level && s.tier === u.tier)) continue;
            newlyAdded++;

            const seedStr = name + u.level + u.tier + reseed;
            const seed = hashSeed(seedStr);
            const gearIndex = deterministicIndex(seed, pool.length);
            const themeName = getThemeForLevelTier(u.level, u.tier);
            const theme = THEMES[themeName];
            const appList = theme && theme.application ? theme.application : ['detail'];
            const effectList = theme && theme.effect ? theme.effect : ['effect'];
            const app = appList[deterministicIndex(seed + 1, appList.length)];
            const effect = effectList[deterministicIndex(seed + 2, effectList.length)];

            const gearId = pool[gearIndex] ? pool[gearIndex].id : (pool[0] && pool[0].id);
            const gearLabel = (pool.find(g => g.id === gearId) || {}).label || 'gear';

            let narrative = (NARRATIVE_TEMPLATES[u.tier] || NARRATIVE_TEMPLATES[0])
                .replace('[Theme]', themeName).replace('[effect]', effect);

            state.subTiers.push({
                level: u.level,
                tier: u.tier,
                xpThreshold: u.xpThreshold,
                selectedGearId: gearId,
                active: true,
                narrative,
                rewardGold: 30,
                application: app,
                effect
            });
        }
        saveState();
        // Celebrate only real unlocks, not the catch-up pass when the page first loads.
        if (newlyAdded > 0 && !options.silent) {
            playUnlockSound();
            const hero = document.getElementById('bp-dashboard-hero');
            if (hero) {
                hero.classList.add('bp-unlock-sparkle');
                setTimeout(() => hero.classList.remove('bp-unlock-sparkle'), 1200);
            }
        }
        return { nextMeta, list, newlyAdded };
    }







    // --- Unlock sound (optional) ---
    function playUnlockSound() {
        if (!state.soundEnabled) return;
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.frequency.setValueAtTime(523, ctx.currentTime);
            osc.frequency.setValueAtTime(659, ctx.currentTime + 0.1);
            gain.gain.setValueAtTime(0.15, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2);
            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + 0.2);
        } catch (_) {}
    }

    // --- UI ---

    /** Accent colour for each material: the level title, progress bar and sidebar use it. */
    const MATERIAL_COLORS = {
        Cotton: '#E3D5BE', Wool: '#C9B28F', Lace: '#E4BFD2', Leather: '#B9814F', Silk: '#B99BDB',
        Wood: '#B0814F', Pottery: '#D07A4E', Tin: '#AEB6BD', Bronze: '#CD8C4C', Iron: '#97A0A8',
        Steel: '#9DB6CB', Porcelain: '#D5E2EC', Crystal: '#8FDCEB', Silver: '#C3CAD4', Pearl: '#E6DACB',
        Coral: '#F2907E', Ruby: '#E8566E', Sapphire: '#6A95EA', Gold: '#E5BC5C', Diamond: '#B9ECFB'
    };

    const TIER_MEANINGS = [
        'minimal trim and starter detail',
        'a clearer upgrade with more visible trim and texture',
        'layered embellishment and emblem work',
        'a fully realized matched set in its most elaborate form'
    ];

    function getMaterialColor(material) {
        return MATERIAL_COLORS[material] || '#E5BC5C';
    }

    /** Where this level's bar starts and ends. Level 20 has no span, so the bar is simply full. */
    function getLevelSpan(level) {
        const thresholds = getSubTierThresholds(level);
        const start = thresholds[0] ? thresholds[0].xp : 0;
        const end = level >= 20 ? 355000 : window.BattlePassData.XP_TABLE[level];
        return { start, end, range: end - start, thresholds };
    }

    function getLevelPct(xp, span) {
        if (span.range <= 0) return 100;
        return Math.max(0, Math.min(100, ((xp - span.start) / span.range) * 100));
    }

    /**
     * The next intensity or material to earn: the next quarter of this level, or else the next level's
     * material. Null once everything is earned.
     */
    function getNextUnlock(xp) {
        const level = getLevelFromXp(xp);
        const own = getSubTierThresholds(level).find(t => xp < t.xp);
        if (own) return { level, tier: own.tier, xp: own.xp, need: own.xp - xp };
        if (level < 20) {
            const at = window.BattlePassData.XP_TABLE[level];
            return { level: level + 1, tier: 0, xp: at, need: at - xp };
        }
        return null;
    }

    function describeNextUnlock(next) {
        const material = getThemeForLevelTier(next.level, 0);
        if (next.tier === 0) return 'Level ' + next.level + ' and a new material: ' + material + '.';
        if (next.tier > 3) return 'The final Diamond reward.';
        return getTierName(next.tier) + ' ' + material + ': gear in ' + material + ' can show ' + TIER_MEANINGS[next.tier] + '.';
    }

    function renderDashboardHero() {
        const xp = getTotalXp();
        const level = getLevelFromXp(xp);
        const material = getThemeForLevelTier(level, 0);
        const hero = document.getElementById('bp-dashboard-hero');
        if (!hero) return;
        hero.setAttribute('data-level', Math.min(level, 20));
        document.querySelector('.battle-pass-app')?.style.setProperty('--bp-mat', getMaterialColor(material));
        const setText = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
        setText('bp-hero-level', level);
        setText('bp-hero-theme', material);
        setText('bp-hero-kicker', 'Level ' + level + ' material');
        setText('bp-hero-xp', xp.toLocaleString());
        setText('bp-hero-xp-next', level < 20
            ? (window.BattlePassData.XP_TABLE[level] - xp).toLocaleString() + ' to Level ' + (level + 1) + ' \u00b7 ' + window.BattlePassData.XP_TABLE[level].toLocaleString()
            : 'Top level reached');

        const span = getLevelSpan(level);
        const fillEl = document.getElementById('bp-progress-fill');
        if (fillEl) fillEl.style.width = getLevelPct(xp, span) + '%';

        const markersEl = document.getElementById('bp-progress-tier-markers');
        if (markersEl) {
            markersEl.innerHTML = '';
            span.thresholds.slice(1, 4).forEach(t => {
                const div = document.createElement('div');
                div.className = 'bp-progress-tier-marker';
                div.style.left = (span.range ? ((t.xp - span.start) / span.range) * 100 : 0) + '%';
                markersEl.appendChild(div);
            });
        }

        const next = getNextUnlock(xp);
        const stepsEl = document.getElementById('bp-tier-steps');
        if (stepsEl) {
            stepsEl.innerHTML = '';
            span.thresholds.slice(0, 4).forEach(t => {
                const earned = xp >= t.xp;
                const isNext = !!next && next.level === level && next.tier === t.tier;
                const li = document.createElement('li');
                li.className = 'bp-tier-step' + (earned ? ' is-earned' : isNext ? ' is-next' : ' is-locked');
                const name = document.createElement('span');
                name.className = 'bp-tier-step-name';
                name.innerHTML = earned
                    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>'
                    : isNext
                        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>'
                        : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
                name.appendChild(document.createTextNode(getTierName(t.tier)));
                const meta = document.createElement('span');
                meta.className = 'bp-tier-step-meta';
                meta.textContent = t.xp.toLocaleString() + (isNext ? ' \u00b7 next' : earned ? '' : ' \u00b7 locked');
                li.appendChild(name);
                li.appendChild(meta);
                li.setAttribute('aria-label', getTierName(t.tier) + ' at ' + t.xp.toLocaleString() + ' XP, ' + (earned ? 'earned' : isNext ? 'next' : 'locked'));
                stepsEl.appendChild(li);
            });
        }

        setText('bp-next-unlock-kicker', next ? 'Next unlock \u00b7 ' + next.need.toLocaleString() + ' XP' : 'All unlocked');
        setText('bp-next-unlock-text', next ? describeNextUnlock(next) : 'Every material and intensity is yours.');
        updateXpPreview();
        renderHeroPortrait();
        renderSidebar();
    }

    /** Character summary at the top of the sidebar. */
    function renderSidebar() {
        const level = getLevelFromXp(getTotalXp());
        const cls = ((state.character && state.character.class) || '').trim();
        const meta = document.getElementById('bp-side-meta');
        if (meta) meta.textContent = state.currentXp > 0 ? [cls, 'Level ' + level].filter(Boolean).join(' \u00b7 ') : (cls || 'No XP yet');
        const nameEl = document.getElementById('bp-char-card-name');
        if (nameEl) nameEl.textContent = ((state.character && state.character.name) || '').trim() || 'Your character';
    }

    /** While XP is being typed, show on the bar and in words what adding it would do. */
    function updateXpPreview() {
        const amountEl = document.getElementById('bp-xp-amount');
        const previewEl = document.getElementById('bp-xp-preview');
        const ghostEl = document.getElementById('bp-progress-ghost');
        if (!amountEl || !previewEl) return;
        const raw = amountEl.value.trim();
        const typed = /^\d+$/.test(raw) ? parseInt(raw, 10) : 0;
        const editing = editingXpLogId ? state.xpLog.find(e => e.id === editingXpLogId) : null;
        const now = getTotalXp();
        const delta = editing ? typed - editing.xp : typed;
        const after = Math.max(0, now + delta);
        const hideGhost = () => { if (ghostEl) ghostEl.style.width = '0'; };
        previewEl.classList.remove('is-gain');
        if (!typed || state.xpLog.length === 0 || delta === 0) {
            hideGhost();
            previewEl.textContent = state.xpLog.length === 0 || editing ? '' : 'Type the XP to see what it unlocks.';
            return;
        }
        const level = getLevelFromXp(now);
        const span = getLevelSpan(level);
        if (ghostEl) {
            const from = getLevelPct(now, span);
            const to = getLevelPct(after, span);
            ghostEl.style.left = Math.min(from, to) + '%';
            ghostEl.style.width = Math.abs(to - from) + '%';
        }
        if (delta < 0) {
            previewEl.textContent = 'Total becomes ' + after.toLocaleString() + ' XP.';
            return;
        }
        const unlocked = diffUnlocks(getUnlockSnapshot(now), getUnlockSnapshot(after));
        const levelAfter = getLevelFromXp(after);
        if (unlocked.length) {
            previewEl.classList.add('is-gain');
            const names = unlocked.slice(0, 3).map(u => {
                if (u.isNew) return u.material;
                const tiers = [];
                for (let t = u.from + 1; t <= u.to; t++) tiers.push(getTierName(t));
                return tiers.join(' + ') + ' ' + u.material;
            });
            previewEl.textContent = (levelAfter > level ? 'Level ' + levelAfter + '! ' : '') + 'Unlocks ' + names.join(', ') + (unlocked.length > 3 ? ' and more' : '') + '.';
            return;
        }
        const next = getNextUnlock(after);
        previewEl.textContent = next
            ? next.need.toLocaleString() + ' XP left to ' + (next.tier === 0 ? getThemeForLevelTier(next.level, 0) : getTierName(next.tier) + ' ' + getThemeForLevelTier(next.level, 0)) + ' after this.'
            : 'Total becomes ' + after.toLocaleString() + ' XP.';
    }

    function renderCharacterCard() {
        renderSidebar();
        renderHeroPortrait();
        renderGeneratePreview();
    }

    function renderReferencePortrait() {
        const imgEl = document.getElementById('bp-reference-img');
        const emptyEl = document.getElementById('bp-reference-empty');
        const fromDisplayBtn = document.getElementById('bp-reference-from-display');
        const clearBtn = document.getElementById('bp-reference-clear');
        const triggerBtn = document.getElementById('bp-portrait-trigger');
        const refSrc = getPortraitSrc();
        if (imgEl && emptyEl) {
            if (refSrc) {
                imgEl.src = resolveImageUrl(refSrc);
                imgEl.classList.remove('is-hidden');
                emptyEl.classList.add('is-hidden');
            } else {
                imgEl.removeAttribute('src');
                imgEl.classList.add('is-hidden');
                emptyEl.classList.remove('is-hidden');
            }
        }
        const displaySrc = getDisplayPortraitSrc();
        if (fromDisplayBtn) fromDisplayBtn.classList.toggle('is-hidden', !displaySrc || displaySrc === refSrc);
        if (clearBtn) clearBtn.classList.toggle('is-hidden', !refSrc);
        if (triggerBtn) triggerBtn.textContent = refSrc ? 'Replace reference' : 'Upload reference';
    }

    function renderHeroPortrait() {
        renderReferencePortrait();
        const imgEl = document.getElementById('bp-hero-portrait-img');
        const placeholderEl = document.getElementById('bp-hero-portrait-placeholder');
        const url = getDisplayPortraitSrc();
        const src = url ? resolveImageUrl(url) : '';
        if (imgEl && placeholderEl) {
            if (src) {
                imgEl.src = src;
                imgEl.classList.add('bp-hero-portrait-visible');
                placeholderEl.classList.add('is-hidden');
            } else {
                imgEl.removeAttribute('src');
                imgEl.classList.remove('bp-hero-portrait-visible');
                placeholderEl.classList.remove('is-hidden');
            }
        }
        const sideImg = document.getElementById('bp-side-portrait');
        const sideEmpty = document.getElementById('bp-side-portrait-empty');
        if (sideImg && sideEmpty) {
            if (src) sideImg.src = src; else sideImg.removeAttribute('src');
            sideImg.classList.toggle('is-hidden', !src);
            sideEmpty.classList.toggle('is-hidden', !!src);
        }
    }


    function getGearTypesForLoadout() {
        const custom = (state.catalog?.customGear || []).map(g => g.name || g.label).filter(Boolean);
        const builtIn = GEAR_TYPES.filter(g => g !== 'None');
        return ['None', ...builtIn, ...custom.filter(n => !GEAR_TYPES.includes(n))];
    }

    function getUsedGearTypes(excludeSlotIndex) {
        const slots = state.look?.slots || [];
        const used = new Set();
        slots.forEach((s, i) => {
            if (i === excludeSlotIndex) return;
            const gt = (s.gearType || '').trim();
            if (gt && gt !== 'Accent' && gt !== 'None') used.add(gt);
        });
        return used;
    }

    function getGearIconSvg(gearType) {
        const icons = {
            Breastplate: '<path d="M12 2 L6 6 L6 10 L12 14 L18 10 L18 6 Z" fill="currentColor" stroke="currentColor" stroke-width="1"/>',
            Shield: '<path d="M12 2 L20 6 L20 14 L12 22 L4 14 L4 6 Z" fill="none" stroke="currentColor" stroke-width="1.5"/>',
            Mace: '<path d="M12 2 L12 14 M10 10 L14 10 M12 14 L10 18 M12 14 L14 18" fill="none" stroke="currentColor" stroke-width="1.5"/>',
            Boots: '<path d="M6 14 L10 14 L10 20 L6 20 Z M14 14 L18 14 L18 20 L14 20 Z" fill="currentColor" stroke="currentColor" stroke-width="1"/>',
            Pants: '<path d="M8 4 L8 16 L6 20 L10 20 L10 16 M16 4 L16 16 L14 20 L18 20 L18 16" fill="none" stroke="currentColor" stroke-width="1"/>',
            Cloak: '<path d="M12 2 L20 8 L20 18 L12 22 L4 18 L4 8 Z" fill="none" stroke="currentColor" stroke-width="1"/>',
            Belt: '<path d="M4 10 L20 10 M4 12 L20 12" stroke="currentColor" stroke-width="1.5"/>',
            Gloves: '<path d="M6 8 L10 12 L10 18 L6 18 Z M14 8 L18 12 L18 18 L14 18 Z" fill="currentColor" stroke="currentColor" stroke-width="1"/>',
            Helm: '<path d="M12 2 L18 6 L18 12 L12 16 L6 12 L6 6 Z" fill="none" stroke="currentColor" stroke-width="1"/>',
            Accent: '<circle cx="12" cy="12" r="6" fill="none" stroke="currentColor" stroke-width="1.5"/>',
            None: '<path d="M4 4 L20 20 M20 4 L4 20" stroke="currentColor" stroke-width="1.5"/>'
        };
        const path = icons[gearType] || icons.Accent;
        return `<svg class="bp-gear-icon" viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
    }

    function renderLoadoutSlot(slot, index) {
        const used = getUsedGearTypes(index);
        const gt = slot.gearType || 'Accent';
        const loadoutMaterials = getLoadoutMaterials();
        const rawMat = (slot.material || 'Leather').trim() || 'Leather';
        const mat = loadoutMaterials.includes(rawMat) ? rawMat : loadoutMaterials[loadoutMaterials.length - 1] || 'Leather';
        const isOverridden = !!state.look?.slotTierOverride?.[index];
        const displayTier = isOverridden ? (slot.tier || 'T0') : (state.look?.globalTier ?? 'T0');
        const effectiveTier = getEffectiveTier(slot, index);
        const gearTypes = getGearTypesForLoadout();
        const gearOptions = gearTypes.map(g => {
            const disabled = used.has(g) && g !== 'Accent' && g !== 'None' ? ' disabled' : '';
            const sel = gt === g ? ' selected' : '';
            return `<option value="${g}"${sel}${disabled}>${g}</option>`;
        }).join('');
        const matDropdownOptions = loadoutMaterials.map(m => {
            const selected = mat === m ? ' bp-mat-dropdown-option-selected' : '';
            return `<button type="button" class="bp-mat-dropdown-option bp-mat-${m.toLowerCase()}${selected}" role="option" data-action="set-material" data-slot="${index}" data-value="${m}" aria-selected="${mat === m}">${getMaterialIconSvg(m)}<span>${m}</span></button>`;
        }).join('');
        const maxUnlockedTier = getMaxUnlockedTierIndexForMaterial(mat);
        // What the prompt will use: the chosen tier, capped at what this material has unlocked.
        const usedTierName = getTierName(Math.min(tierToIndex(effectiveTier), maxUnlockedTier));
        const tierButtons = LOADOUT_TIERS.map(t => {
            const tierIdx = tierToIndex(t);
            const locked = tierIdx > maxUnlockedTier;
            const active = displayTier === t;
            return `<button type="button" class="bp-intensity-option${active ? ' is-active' : ''}${locked ? ' is-locked' : ''}" data-action="set-tier" data-slot="${index}" data-value="${t}" aria-pressed="${active}"${locked ? ' disabled' : ''} title="${locked ? 'Unlock with more XP' : getTierName(t)}">${getTierName(t)}</button>`;
        }).join('');
        const summary = gt === 'None' ? 'Empty slot' : `${usedTierName} ${mat} ${gt}`;
        return `
            <section class="bp-loadout-slot bp-card" data-slot-index="${index}" aria-label="Slot ${index + 1}">
                <div class="bp-slot-head">
                    <span class="bp-slot-num" aria-hidden="true">${index + 1}</span>
                    <span class="bp-slot-summary">${summary}</span>
                </div>
                <div class="bp-slot-fields">
                    <label class="bp-slot-field">
                        <span class="bp-slot-control-label">Gear</span>
                        <select class="bp-gear-select" data-action="set-gear" data-slot="${index}" data-field="gearType" aria-label="Slot ${index + 1} gear">${gearOptions}</select>
                    </label>
                    <div class="bp-slot-field">
                        <span class="bp-slot-control-label">Material</span>
                        <div class="bp-mat-dropdown" data-slot="${index}">
                            <div class="bp-mat-dropdown-wrap">
                                <button type="button" class="bp-mat-dropdown-trigger bp-mat-${mat.toLowerCase()}" aria-expanded="false" aria-haspopup="listbox" aria-label="Slot ${index + 1} material: ${mat}" title="${mat}">
                                    <span class="bp-mat-dropdown-trigger-icon">${getMaterialIconSvg(mat)}</span>
                                    <span class="bp-mat-dropdown-trigger-label">${mat}</span>
                                    <span class="bp-mat-dropdown-chevron" aria-hidden="true">&#9662;</span>
                                </button>
                                <div class="bp-mat-dropdown-panel" role="listbox" aria-hidden="true">
                                    ${matDropdownOptions}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="bp-slot-intensity">
                    <span class="bp-slot-control-label" id="bp-intensity-label-${index}">Intensity</span>
                    <div class="bp-intensity" role="group" aria-labelledby="bp-intensity-label-${index}">${tierButtons}</div>
                </div>
            </section>
        `;
    }

    function renderLoadout() {
        const grid = document.getElementById('bp-loadout-grid');
        if (!grid) return;
        const slots = state.look?.slots || [];
        grid.innerHTML = '';
        for (let i = 0; i < 4; i++) {
            const slot = slots[i] || { gearType: 'Accent', material: 'Leather', tier: 'T0' };
            grid.insertAdjacentHTML('beforeend', renderLoadoutSlot(slot, i));
        }
    }



    function getThemeEmoji(name) {
        const map = { Cotton: '🧵', Wool: '🧶', Lace: '🎀', Leather: '👜', Silk: '👘', Wood: '🪵', Pottery: '🫖', Tin: '🥫', Bronze: '🥉', Iron: '⚙️', Steel: '🔩', Porcelain: '🪆', Crystal: '💎', Silver: '🥈', Pearl: '🦪', Coral: '🪸', Ruby: '🔴', Sapphire: '🔵', Gold: '🥇', Diamond: '💠' };
        return map[name] || '✨';
    }

    function isCharacterSatisfied() {
        return ((state.character && state.character.class) || '').trim() !== '';
    }

    function isGearSatisfied() {
        return true;
    }

    function isTabLocked(tabId) {
        if (state.currentXp === 0) {
            return ['character', 'catalog', 'dashboard', 'gallery', 'timeline'].includes(tabId);
        }
        const charOk = isCharacterSatisfied();
        const gearOk = isGearSatisfied();
        if (tabId === 'character') return false;
        if (tabId === 'catalog') return !charOk;
        if (tabId === 'dashboard' || tabId === 'gallery' || tabId === 'timeline') return !charOk || !gearOk;
        return false;
    }

    function updateTabsForXp() {
        const tabOrder = ['xp', 'timeline', 'dashboard', 'gallery', 'character', 'catalog', 'settings'];
        let activeTabId = null;
        document.querySelectorAll('.bp-tab').forEach(tab => {
            const tabId = tab.getAttribute('data-tab');
            const locked = isTabLocked(tabId);
            if (locked) {
                tab.classList.add('bp-tab-disabled');
                tab.setAttribute('aria-disabled', 'true');
            } else {
                tab.classList.remove('bp-tab-disabled');
                tab.removeAttribute('aria-disabled');
            }
            if (tab.classList.contains('active')) activeTabId = tabId;
        });
        const flowBtn = document.getElementById('bp-flow-open');
        if (flowBtn) flowBtn.classList.toggle('is-hidden', isTabLocked('dashboard') || !(state.xpLog || []).length);
        if (activeTabId && isTabLocked(activeTabId)) {
            const firstUnlocked = tabOrder.find(id => !isTabLocked(id));
            const tab = document.querySelector('.bp-tab[data-tab="' + firstUnlocked + '"]');
            const panel = document.getElementById('bp-tab-' + firstUnlocked);
            if (tab && panel) {
                document.querySelectorAll('.bp-tab').forEach(t => t.classList.remove('active'));
                document.querySelectorAll('.bp-tab-content').forEach(c => c.classList.remove('active'));
                tab.classList.add('active');
                panel.classList.add('active');
            }
        }
    }

    let editingXpLogId = null;

    function formatLogDate(iso) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
        if (!m) return iso || '';
        const d = new Date(+m[1], +m[2] - 1, +m[3]);
        return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    }

    /** Log entries newest first: by date, then by the order they were added. Starting XP is always the oldest. */
    function getSortedXpLog() {
        return (state.xpLog || [])
            .map((e, i) => ({ e, i }))
            .sort((a, b) => ((a.e.kind === 'start') - (b.e.kind === 'start')) || b.e.date.localeCompare(a.e.date) || (b.i - a.i))
            .map(x => x.e);
    }

    function getLatestXpLogEntry() {
        return getSortedXpLog()[0] || null;
    }

    function updateXpSectionCopy() {
        const heading = document.getElementById('bp-xp-heading');
        const help = document.getElementById('bp-xp-help');
        const label = document.getElementById('bp-xp-label');
        const submit = document.getElementById('bp-xp-submit');
        const cancel = document.getElementById('bp-xp-cancel');
        const total = document.getElementById('bp-xp-total');
        if (total) total.textContent = (state.currentXp + state.passXp).toLocaleString();
        if (!heading || !help || !label || !submit) return;
        const editing = editingXpLogId ? state.xpLog.find(e => e.id === editingXpLogId) : null;
        if (editing) {
            heading.textContent = 'Edit XP entry';
            help.textContent = 'Change the entry, then save. The total and unlocks update to match.';
            label.textContent = editing.kind === 'start' ? 'Starting XP' : 'XP gained';
            submit.textContent = 'Save changes';
        } else if (state.xpLog.length === 0) {
            heading.textContent = 'Enter starting XP';
            help.textContent = 'Enter the character\'s XP so far to unlock the other sections. After that, add the XP from each adventure here.';
            label.textContent = 'Starting XP';
            submit.textContent = 'Set starting XP';
        } else {
            heading.textContent = 'Log an adventure';
            help.textContent = 'Add the XP from the session. You can edit or delete any entry later.';
            label.textContent = 'XP gained';
            submit.textContent = 'Add XP';
        }
        if (cancel) cancel.classList.toggle('is-hidden', !editing);
    }

    function renderXpLog() {
        const wrap = document.getElementById('bp-xp-log-wrap');
        const list = document.getElementById('bp-xp-log');
        if (!wrap || !list) return;
        const entries = getSortedXpLog();
        wrap.classList.toggle('is-hidden', entries.length === 0);
        list.innerHTML = '';
        for (const e of entries) {
            const li = document.createElement('li');
            li.className = 'bp-xp-log-item' + (e.id === editingXpLogId ? ' is-editing' : '');
            const main = document.createElement('div');
            main.className = 'bp-xp-log-main';
            const top = document.createElement('div');
            top.className = 'bp-xp-log-top';
            const amount = document.createElement('span');
            amount.className = 'bp-xp-log-amount';
            amount.textContent = (e.kind === 'start' ? 'Starting XP ' : '+') + e.xp.toLocaleString() + (e.kind === 'start' ? '' : ' XP');
            const date = document.createElement('span');
            date.className = 'bp-xp-log-date';
            date.textContent = formatLogDate(e.date);
            top.appendChild(amount);
            top.appendChild(date);
            main.appendChild(top);
            if (e.name) {
                const name = document.createElement('div');
                name.className = 'bp-xp-log-name';
                name.textContent = e.name;
                main.appendChild(name);
            }
            if (e.note) {
                const note = document.createElement('div');
                note.className = 'bp-xp-log-note';
                note.textContent = e.note;
                main.appendChild(note);
            }
            const actions = document.createElement('div');
            actions.className = 'bp-xp-log-actions';
            const icons = {
                edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>',
                delete: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>'
            };
            for (const [action, text] of [['edit', 'Edit entry'], ['delete', 'Delete entry']]) {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'bp-icon-btn bp-icon-btn-sm';
                b.innerHTML = icons[action];
                b.setAttribute('aria-label', text);
                b.title = text;
                b.setAttribute('data-xp-action', action);
                b.setAttribute('data-xp-id', e.id);
                actions.appendChild(b);
            }
            li.appendChild(main);
            li.appendChild(actions);
            list.appendChild(li);
        }
    }

    function showXpMessage(text, isError) {
        const el = document.getElementById('bp-xp-error');
        if (!el) return;
        el.textContent = text || '';
        el.classList.toggle('is-hidden', !text);
        el.classList.toggle('is-success', !!text && !isError);
    }

    /** Recompute the total from the log and bring unlocks, tabs and the dashboard in line with it. */
    function applyXpChange() {
        state.currentXp = sumXpLog();
        const xp = state.currentXp + state.passXp;
        // Tiers above the new total (after a delete or a smaller edit) are locked again.
        // Unlock rolls are seeded, so re-earning a tier brings back the same reward.
        state.subTiers = state.subTiers.filter(s => (s.xpThreshold || 0) <= xp);
        reconcileLoadoutMaterials();
        ensureUnlocks();
        saveState();
        updateXpSectionCopy();
        renderXpLog();
        updateTabsForXp();
        renderDashboardHero();
        renderLoadout();
        renderGallery();
        updateGenerateButton();
    }

    /**
     * Swap any slot material above the current level for the highest one still unlocked,
     * matching what the Loadout shows, so a re-locked material can't stay in the prompt.
     */
    function reconcileLoadoutMaterials() {
        const allowed = getLoadoutMaterials();
        const fallback = allowed[allowed.length - 1] || 'Cotton';
        (state.look?.slots || []).forEach(slot => {
            const mat = (slot.material || 'Leather').trim() || 'Leather';
            if (!allowed.includes(mat)) slot.material = fallback;
        });
    }

    // --- Unlock reveal ---

    /** Which materials the Loadout offers at this XP, and the highest tier (0-3) each allows. */
    function getUnlockSnapshot(xp) {
        const snap = {};
        getLoadoutMaterials(xp).forEach(m => { snap[m] = getMaxUnlockedTierIndexForMaterial(m, xp); });
        return snap;
    }

    /** What a rise in XP opened up: new materials, and higher tiers on ones already available. Newest material first. */
    function diffUnlocks(before, after) {
        const out = [];
        Object.keys(after).forEach(m => {
            const from = before[m] != null ? before[m] : -1;
            if (after[m] > from) out.push({ material: m, from, to: after[m], isNew: from < 0 });
        });
        return out.sort((a, b) => THEME_NAMES.indexOf(b.material) - THEME_NAMES.indexOf(a.material));
    }

    function getUnlockBadge(u) {
        if (u.isNew) return 'New material';
        if (u.to === 3 && u.to - u.from > 1) return 'All tiers unlocked';
        if (u.to - u.from > 1) return 'Up to ' + getTierName(u.to) + ' tier';
        return getTierName(u.to) + ' tier unlocked';
    }

    function getUnlockNarrative(u) {
        const theme = THEMES[u.material] || {};
        const effect = (theme.effect && theme.effect[u.to % theme.effect.length]) || 'character';
        return (NARRATIVE_TEMPLATES[u.to] || NARRATIVE_TEMPLATES[0]).replace('[Theme]', u.material).replace('[effect]', effect);
    }

    function closeUnlockReveal() {
        const el = document.getElementById('bp-unlock-reveal');
        if (!el) return;
        el.classList.remove('bp-reveal-open');
        el.setAttribute('aria-hidden', 'true');
    }

    function renderUnlockList(list, unlocks) {
        list.innerHTML = '';
        unlocks.forEach(u => {
            const li = document.createElement('li');
            li.className = 'bp-reveal-item' + (u.isNew ? ' is-new' : '');
            const icon = document.createElement('span');
            icon.className = 'bp-reveal-icon';
            icon.setAttribute('aria-hidden', 'true');
            icon.textContent = getThemeEmoji(u.material);
            const body = document.createElement('div');
            body.className = 'bp-reveal-body';
            const title = document.createElement('div');
            title.className = 'bp-reveal-item-title';
            const name = document.createElement('strong');
            name.textContent = u.material;
            const badge = document.createElement('span');
            badge.className = 'bp-reveal-badge';
            badge.textContent = getUnlockBadge(u);
            title.appendChild(name);
            title.appendChild(badge);
            const detail = document.createElement('div');
            detail.className = 'bp-reveal-detail';
            detail.textContent = getUnlockNarrative(u) + (u.isNew ? ' Available up to ' + getTierName(u.to) + '.' : '');
            body.appendChild(title);
            body.appendChild(detail);
            li.appendChild(icon);
            li.appendChild(body);
            list.appendChild(li);
        });
    }

    function openUnlockReveal(unlocks) {
        const el = document.getElementById('bp-unlock-reveal');
        const list = document.getElementById('bp-reveal-list');
        const sub = document.getElementById('bp-reveal-sub');
        const equipBtn = document.getElementById('bp-reveal-equip');
        if (!el || !list || !unlocks.length) return;
        renderUnlockList(list, unlocks);
        const level = getLevelFromXp(getTotalXp());
        if (sub) sub.textContent = 'Level ' + level + ' \u00b7 ' + getTotalXp().toLocaleString() + ' XP';
        // Offer to put the newest material on every slot, unless it is already there.
        const newest = getLoadoutMaterials().slice(-1)[0];
        const slots = (state.look?.slots || []).filter(sl => (sl.gearType || '') !== 'None');
        const alreadyEquipped = slots.length > 0 && slots.every(sl => (sl.material || '') === newest);
        // Before the character is set up the Loadout is locked, so neither shortcut applies yet.
        const loadoutLocked = isTabLocked('dashboard');
        const loadoutBtn = document.getElementById('bp-reveal-loadout');
        if (loadoutBtn) loadoutBtn.classList.toggle('is-hidden', loadoutLocked);
        if (equipBtn) {
            equipBtn.classList.toggle('is-hidden', loadoutLocked || !newest || alreadyEquipped || slots.length === 0);
            equipBtn.textContent = 'Equip ' + newest + ' on all slots';
            equipBtn.setAttribute('data-material', newest || '');
        }
        el.classList.add('bp-reveal-open');
        el.setAttribute('aria-hidden', 'false');
        const focusTarget = (equipBtn && !equipBtn.classList.contains('is-hidden')) ? equipBtn : document.getElementById('bp-reveal-close');
        // The dialog is still hidden until its fade-in starts, so focus on the next frame.
        if (focusTarget) setTimeout(() => focusTarget.focus(), 50);
    }

    function bindUnlockReveal() {
        const el = document.getElementById('bp-unlock-reveal');
        if (!el) return;
        el.addEventListener('click', (e) => {
            if (e.target.closest('#bp-reveal-close') || e.target.classList.contains('bp-reveal-backdrop')) {
                closeUnlockReveal();
                return;
            }
            if (e.target.closest('#bp-reveal-loadout')) {
                closeUnlockReveal();
                if (!isTabLocked('dashboard')) switchToTab('dashboard');
                return;
            }
            const equip = e.target.closest('#bp-reveal-equip');
            if (equip) {
                const mat = equip.getAttribute('data-material');
                if (!mat) return;
                (state.look?.slots || []).forEach(sl => { if ((sl.gearType || '') !== 'None') sl.material = mat; });
                saveState();
                renderLoadout();
                renderGeneratePreview();
                closeUnlockReveal();
                showXpMessage(mat + ' equipped on all slots. Open Loadout & generate to see the new look.', false);
            }
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && el.classList.contains('bp-reveal-open')) closeUnlockReveal();
        });
    }

    function resetXpForm() {
        editingXpLogId = null;
        const amountEl = document.getElementById('bp-xp-amount');
        const dateEl = document.getElementById('bp-xp-date');
        const nameEl = document.getElementById('bp-xp-name');
        const noteEl = document.getElementById('bp-xp-note');
        if (amountEl) amountEl.value = '';
        if (dateEl) dateEl.value = todayIso();
        if (nameEl) nameEl.value = '';
        if (noteEl) noteEl.value = '';
    }

    /**
     * Add an XP entry (or update one when editingId is given) and bring everything in line with the new total.
     * Returns a message for the user and what the change unlocked. Used by the XP tab and the post-adventure flow.
     */
    function logXpEntry({ xp, date, name, note, editingId }) {
        name = (name || '').slice(0, 80);
        note = (note || '').slice(0, 200);
        const levelBefore = getLevelFromXp(getTotalXp());
        const unlocksBefore = getUnlockSnapshot(getTotalXp());
        let message;
        const editing = editingId ? state.xpLog.find(e => e.id === editingId) : null;
        let entryId;
        if (editing) {
            Object.assign(editing, { xp, date, name, note });
            entryId = editing.id;
            message = 'Entry updated.';
        } else {
            const kind = state.xpLog.length === 0 ? 'start' : 'adventure';
            entryId = xpLogEntryId();
            state.xpLog.push({ id: entryId, kind, date, xp, name, note });
            message = (kind === 'start' ? 'Starting XP set to ' : 'Added ') + xp.toLocaleString() + ' XP.';
        }
        applyXpChange();
        const levelAfter = getLevelFromXp(getTotalXp());
        if (levelAfter > levelBefore) {
            message += ' Level ' + levelAfter + ' reached: ' + getThemeForLevelTier(levelAfter, 0) + ' unlocked!';
        } else if (levelAfter < levelBefore) {
            message += ' Now level ' + levelAfter + '.';
        }
        return { message, unlocked: diffUnlocks(unlocksBefore, getUnlockSnapshot(getTotalXp())), entryId };
    }

    function bindXpAndMilestone() {
        const form = document.getElementById('bp-xp-form');
        const amountEl = document.getElementById('bp-xp-amount');
        const dateEl = document.getElementById('bp-xp-date');
        const nameEl = document.getElementById('bp-xp-name');
        const noteEl = document.getElementById('bp-xp-note');
        const cancelBtn = document.getElementById('bp-xp-cancel');
        const list = document.getElementById('bp-xp-log');
        if (!form || !amountEl || !dateEl) return;
        resetXpForm();
        amountEl.addEventListener('input', updateXpPreview);

        form.addEventListener('submit', (ev) => {
            ev.preventDefault();
            const xp = parseInt(amountEl.value, 10);
            if (isNaN(xp) || xp <= 0 || String(xp) !== amountEl.value.trim()) {
                showXpMessage('Enter the XP as a whole number above 0.', true);
                amountEl.focus();
                return;
            }
            const date = dateEl.value;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
                showXpMessage('Pick a date.', true);
                dateEl.focus();
                return;
            }
            const name = (nameEl ? nameEl.value : '').trim();
            const note = (noteEl ? noteEl.value : '').trim();
            const editingId = editingXpLogId;
            resetXpForm();
            const { message, unlocked } = logXpEntry({ xp, date, name, note, editingId });
            updateXpPreview();
            showXpMessage(message, false);
            if (unlocked.length) openUnlockReveal(unlocked);
        });

        if (cancelBtn) {
            cancelBtn.addEventListener('click', () => {
                resetXpForm();
                showXpMessage('');
                updateXpSectionCopy();
                renderXpLog();
                updateXpPreview();
            });
        }

        if (list) {
            list.addEventListener('click', (ev) => {
                const btn = ev.target.closest('button[data-xp-action]');
                if (!btn) return;
                const id = btn.getAttribute('data-xp-id');
                const entry = state.xpLog.find(e => e.id === id);
                if (!entry) return;
                if (btn.getAttribute('data-xp-action') === 'edit') {
                    editingXpLogId = id;
                    amountEl.value = entry.xp;
                    dateEl.value = entry.date;
                    if (nameEl) nameEl.value = entry.name || '';
                    if (noteEl) noteEl.value = entry.note || '';
                    showXpMessage('');
                    updateXpSectionCopy();
                    renderXpLog();
                    updateXpPreview();
                    amountEl.focus();
                    return;
                }
                const newTotal = state.currentXp + state.passXp - entry.xp;
                const levelNow = getLevelFromXp(state.currentXp + state.passXp);
                const levelAfter = getLevelFromXp(newTotal);
                let msg = 'Delete this entry (' + entry.xp.toLocaleString() + ' XP on ' + formatLogDate(entry.date) + ')? Total XP becomes ' + newTotal.toLocaleString() + '.';
                if (levelAfter < levelNow) msg += ' That drops the character to level ' + levelAfter + ', and the unlocks above it are locked again until the XP is earned back.';
                if (!confirm(msg)) return;
                state.xpLog = state.xpLog.filter(e => e.id !== id);
                if (editingXpLogId === id) resetXpForm();
                applyXpChange();
                showXpMessage('Entry deleted.', false);
            });
        }
    }

    function switchToTab(tabId) {
        const tab = document.querySelector('.bp-tab[data-tab="' + tabId + '"]');
        const panel = document.getElementById('bp-tab-' + tabId);
        if (!tab || !panel) return;
        document.querySelectorAll('.bp-tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.bp-tab-content').forEach(c => c.classList.remove('active'));
        tab.classList.add('active');
        panel.classList.add('active');
        // On narrow screens the sections are a scrolling row; keep the chosen one in view.
        tab.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
        const main = document.querySelector('.bp-main');
        if (main && main.getBoundingClientRect().top < 0) main.scrollIntoView({ block: 'start' });
        if (tabId === 'dashboard') {
            ensureUnlocks();
            renderDashboardHero();
            renderLoadout();
            updateGenerateButton();
            renderGeneratePreview();
        }
        if (tabId === 'catalog') renderCatalog();
        if (tabId === 'gallery') renderGallery();
        if (tabId === 'timeline') renderTimeline();
    }

    function bindTabs() {
        const app = document.querySelector('.battle-pass-app');
        if (!app) return;
        app.addEventListener('click', (e) => {
            const tab = e.target.closest('.bp-tab');
            if (!tab || tab.classList.contains('bp-tab-disabled')) return;
            switchToTab(tab.getAttribute('data-tab'));
        });
    }

    function bindTabNavButtons() {
        const app = document.querySelector('.battle-pass-app');
        if (!app) return;
        app.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-tab-nav]');
            if (!btn) return;
            const target = btn.getAttribute('data-tab-nav');
            if (target && !isTabLocked(target)) switchToTab(target);
        });
    }

    const ART_STYLE_OPTIONS = ['epic high-fantasy', 'dark fantasy', 'classic D&D illustration', 'painterly fantasy', 'cinematic fantasy'];

    /** What each art style tends to look like, shown under the Art style menu. */
    const ART_STYLE_INFO = {
        'epic high-fantasy': { label: 'Epic high-fantasy', text: 'Bright, heroic and polished. Saturated colour, shining metal and glowing magic, like a fantasy book cover.' },
        'dark fantasy': { label: 'Dark fantasy', text: 'Moody and gritty. Low light, deep shadows, muted colours and worn, weathered gear.' },
        'classic D&D illustration': { label: 'Classic D&D illustration', text: 'Like art in the rulebooks. Clean linework, clear detail and a hand-drawn feel.' },
        'painterly fantasy': { label: 'Painterly fantasy', text: 'Looks like an oil painting. Soft, visible brushstrokes and warm, blended colour.' },
        'cinematic fantasy': { label: 'Cinematic fantasy', text: 'Like a still from a fantasy film. Realistic textures, dramatic lighting and depth.' }
    };

    function renderArtStyleHelp() {
        const current = (state.character && state.character.artStyle) || 'epic high-fantasy';
        const desc = document.getElementById('bp-art-style-desc');
        if (desc) desc.textContent = (ART_STYLE_INFO[current] || {}).text || '';
        const list = document.getElementById('bp-art-style-list');
        if (list && !list.childElementCount) {
            ART_STYLE_OPTIONS.forEach(value => {
                const dt = document.createElement('dt');
                dt.textContent = ART_STYLE_INFO[value].label;
                dt.setAttribute('data-style', value);
                const dd = document.createElement('dd');
                dd.textContent = ART_STYLE_INFO[value].text;
                dd.setAttribute('data-style', value);
                list.appendChild(dt);
                list.appendChild(dd);
            });
        }
        if (list) list.querySelectorAll('[data-style]').forEach(el => el.classList.toggle('is-current', el.getAttribute('data-style') === current));
    }

    function bindCharacterForm() {
        const ids = ['bp-char-name', 'bp-char-class', 'bp-art-style', 'bp-motif'];
        ids.forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            const key = id.replace('bp-char-', '').replace('bp-', '').replace(/-/g, '');
            const stateKey = key === 'name' ? 'name' : key === 'class' ? 'class' : key === 'artstyle' ? 'artStyle' : 'motif';
            let initial = state.character[stateKey] || (id === 'bp-art-style' ? 'epic high-fantasy' : '');
            if (id === 'bp-art-style' && !ART_STYLE_OPTIONS.includes(initial)) {
                initial = 'epic high-fantasy';
                state.character.artStyle = initial;
                saveState();
            }
            el.value = initial;
            const event = el.tagName === 'SELECT' ? 'change' : 'input';
            el.addEventListener(event, () => {
                state.character[stateKey] = el.value;
                saveState();
                renderCharacterCard();
                updateTabsForXp();
                if (stateKey === 'artStyle') renderArtStyleHelp();
            });
        });
        renderArtStyleHelp();
        const consistencyEl = document.getElementById('bp-consistency-prompt');
        if (consistencyEl) {
            consistencyEl.value = state.character.consistencyPrompt || '';
            consistencyEl.addEventListener('input', () => {
                state.character.consistencyPrompt = consistencyEl.value;
                saveState();
                renderGeneratePreview();
            });
        }
        const portraitTrigger = document.getElementById('bp-portrait-trigger');
        const canonicalPortraitInput = document.getElementById('bp-hero-portrait-file');
        if (portraitTrigger && canonicalPortraitInput) {
            portraitTrigger.addEventListener('click', () => canonicalPortraitInput.click());
        }
        const soundEl = document.getElementById('bp-sound-toggle');
        if (soundEl) {
            soundEl.checked = state.soundEnabled;
            soundEl.addEventListener('change', () => {
                state.soundEnabled = soundEl.checked;
                try { localStorage.setItem(SOUND_STORAGE_KEY, soundEl.checked ? 'true' : 'false'); } catch (_) {}
            });
        }
    }

    function renderCatalog() {
        const grid = document.getElementById('bp-catalog-gear-grid');
        const customList = document.getElementById('bp-custom-gear-list');
        if (!grid) return;
        const gearTypes = getGearTypesForLoadout();
        grid.innerHTML = gearTypes.filter(g => g !== 'None').map(g => {
            const svg = getGearIconSvg(g);
            return `<div class="bp-catalog-gear-item" aria-label="${g}"><span class="bp-catalog-gear-icon">${svg}</span><span class="bp-catalog-gear-name">${g}</span></div>`;
        }).join('');
        if (customList) {
            const custom = state.catalog?.customGear || [];
            customList.innerHTML = custom.map((g, i) => {
                const name = g.name || g.label || '';
                const emoji = g.emoji || '';
                return `<span class="bp-custom-gear-chip"><span class="bp-custom-gear-emoji">${emoji}</span>${name} <button type="button" class="bp-custom-gear-remove" data-index="${i}" aria-label="Remove ${name}">×</button></span>`;
            }).join('');
        }
    }

    function bindCatalog() {
        const grid = document.getElementById('bp-catalog-gear-grid');
        const nameEl = document.getElementById('bp-custom-gear-name');
        const emojiEl = document.getElementById('bp-custom-gear-emoji');
        const addBtn = document.getElementById('bp-catalog-add-custom');
        const customList = document.getElementById('bp-custom-gear-list');
        if (addBtn && nameEl) {
            addBtn.addEventListener('click', () => {
                const name = (nameEl.value || '').trim();
                if (!name) return;
                if (GEAR_TYPES.includes(name)) return;
                state.catalog = state.catalog || { customGear: [] };
                state.catalog.customGear = state.catalog.customGear || [];
                if (state.catalog.customGear.some(g => (g.name || g.label) === name)) return;
                state.catalog.customGear.push({ name, emoji: (emojiEl?.value || '').trim().slice(0, 2) });
                nameEl.value = '';
                if (emojiEl) emojiEl.value = '';
                saveState();
                renderCatalog();
                renderLoadout();
                renderGeneratePreview();
            });
        }
        if (customList) {
            customList.addEventListener('click', (e) => {
                const btn = e.target.closest('.bp-custom-gear-remove');
                if (!btn) return;
                const idx = parseInt(btn.getAttribute('data-index'), 10);
                if (isNaN(idx)) return;
                state.catalog.customGear = (state.catalog?.customGear || []).filter((_, i) => i !== idx);
                saveState();
                renderCatalog();
                renderLoadout();
                renderGeneratePreview();
            });
        }
    }

    function updateGenerateButton() { renderGeneratePreview(); }

    function bindGenerateAndExport() {
        const composedEl = document.getElementById('bp-composed-prompt');
        const copyBtn = document.getElementById('bp-copy-prompt');
        if (copyBtn && composedEl) {
            copyBtn.addEventListener('click', () => {
                composedEl.select();
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(composedEl.value).catch(() => document.execCommand('copy'));
                } else {
                    document.execCommand('copy');
                }
                copyBtn.textContent = 'Copied!';
                setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1500);
            });
        }

        const exportBtn = document.getElementById('bp-export-json');
        if (exportBtn) {
            exportBtn.addEventListener('click', () => {
                const data = { ...getSaveData(), exportedAt: new Date().toISOString() };
                const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                const who = ((state.character && state.character.name) || 'character').trim().replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'character';
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = 'battle-pass-' + who + '-' + todayIso() + '.json';
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            });
        }

        const importBtn = document.getElementById('bp-import-json');
        const importFile = document.getElementById('bp-import-file');
        if (importBtn && importFile) {
            importBtn.addEventListener('click', () => importFile.click());
            importFile.addEventListener('change', () => {
                const f = importFile.files && importFile.files[0];
                importFile.value = '';
                if (!f) return;
                const reader = new FileReader();
                reader.onload = () => {
                    let parsed;
                    try {
                        parsed = JSON.parse(reader.result);
                    } catch (_) {
                        alert('That file is not valid JSON, so nothing was imported.');
                        return;
                    }
                    if (!parsed || parsed.schemaVersion !== SCHEMA_VERSION || typeof parsed.character !== 'object') {
                        alert('That file is not a Cosmetic Battle Pass backup, so nothing was imported.');
                        return;
                    }
                    const name = (parsed.character && parsed.character.name) || 'this character';
                    const when = parsed.exportedAt ? ' from ' + new Date(parsed.exportedAt).toLocaleString() : '';
                    const galleryCount = Array.isArray(parsed.gallery) ? parsed.gallery.length : 0;
                    // Backups exported before this version have no gallery: keep the current one.
                    const keepGallery = !Array.isArray(parsed.gallery);
                    let msg = 'Replace everything here with the backup of ' + name + when + '?';
                    msg += keepGallery
                        ? ' That backup has no gallery, so your current gallery is kept.'
                        : ' It has ' + galleryCount + ' gallery image' + (galleryCount === 1 ? '' : 's') + '.';
                    msg += ' Your current data will be overwritten.';
                    if (!confirm(msg)) return;
                    if (keepGallery) parsed.gallery = state.gallery;
                    if (!applySavedState(parsed)) {
                        alert('That backup could not be read, so nothing was imported.');
                        return;
                    }
                    try {
                        localStorage.setItem(STORAGE_KEY, JSON.stringify(getSaveData()));
                    } catch (_) {
                        alert('The backup is too big for this browser storage, so nothing was imported.');
                        location.reload();
                        return;
                    }
                    location.reload();
                };
                reader.readAsText(f);
            });
        }
    }

    let lastGenResult = null;

    /** The image prompt: each loadout slot described with its own material wording and tier. */
    function buildLookPrompt() {
        const W = window.BattlePassWording;
        const slots = (state.look?.slots || []).slice(0, 4);
        const motif = (state.character && state.character.motif || '').trim();
        const items = [];
        for (let i = 0; i < slots.length; i++) {
            const s = slots[i];
            const gt = (s.gearType || 'Accent').trim() || 'Accent';
            if (gt === 'None') continue;
            const mat = (s.material || 'Leather').trim() || 'Leather';
            const matCap = mat.charAt(0).toUpperCase() + mat.slice(1).toLowerCase();
            const tierIndex = Math.min(tierToIndex(getEffectiveTier(s, i)), getMaxUnlockedTierIndexForMaterial(matCap));
            const gearName = gt === 'Accent' ? 'accent pieces (trim, jewelry, small details)' : gt.toLowerCase();
            items.push(`${items.length + 1}) ${matCap} ${gearName}, ${getTierName(tierIndex)} tier: ${W.getMaterialWording(matCap, gt)}; ${W.getTierWording(tierIndex, motif)}.`);
        }
        if (items.length === 0) return null;

        const cls = (state.character && state.character.class) ? state.character.class : 'adventurer';
        const artStyle = (state.character && state.character.artStyle) ? state.character.artStyle : 'epic high-fantasy';
        const gearText = 'Gear, one item at a time (each item uses only its own material): ' + items.join(' ');
        const motifText = motif ? ` Keep the ${motif} consistent wherever it appears.` : '';
        const hasPortrait = !!getPortraitSrc();
        const placeholderCharacterPrompt = `Fantasy ${cls} adventurer in starting gear, ${artStyle} D&D art style.`;
        return hasPortrait
            ? `Take this exact character portrait and equip the character with this upgraded gear. ${gearText} Keep the original pose, face, body, lighting and ${artStyle} art style; change only the gear listed.${motifText}`
            : `First create a base portrait from this character prompt: "${placeholderCharacterPrompt}". Then equip that character with this gear. ${gearText} Keep the pose, face and ${artStyle} art style consistent.${motifText}`;
    }

    function renderCurrentBuild() {
        renderBuildChipsInto(document.getElementById('bp-build-chips'));
    }

    function renderBuildChipsInto(container) {
        if (!container) return;
        const slots = state.look?.slots || [];
        const labels = slots.map((s, i) => {
            const gt = (s.gearType || 'Accent').trim() || 'Accent';
            if (gt === 'None') return null;
            const mat = (s.material || 'Leather').trim() || 'Leather';
            // Same tier the prompt uses: the chosen one, capped at what this material has unlocked.
            const tierName = getTierName(Math.min(tierToIndex(getEffectiveTier(s, i)), getMaxUnlockedTierIndexForMaterial(mat)));
            return `${tierName} ${mat} ${gt}`;
        }).filter(Boolean);
        container.innerHTML = labels.length === 0
            ? '<span class="bp-build-chip bp-build-empty">All slots None</span>'
            : labels.map(l => `<span class="bp-build-chip">${l}</span>`).join('');
    }

    function renderGeneratePreview() {
        const portraitEl = document.getElementById('bp-gen-preview-portrait');
        const portraitImg = document.getElementById('bp-gen-reference-img');
        const portraitSrc = getPortraitSrc();
        const modelEl = document.getElementById('bp-gen-preview-model');
        const composedEl = document.getElementById('bp-composed-prompt');
        const qualityEl = document.getElementById('bp-gen-quality');
        const modelSelectEl = document.getElementById('bp-gen-model');
        const prompt = getFinalPrompt();

        if (portraitImg) {
            if (portraitSrc) portraitImg.src = portraitSrc;
            else portraitImg.removeAttribute('src');
            portraitImg.classList.toggle('is-hidden', !portraitSrc);
        }
        if (portraitEl) portraitEl.hidden = !!portraitSrc;
        if (modelEl && modelSelectEl && qualityEl) {
            modelEl.textContent = 'Model: ' + (modelSelectEl.value || 'gpt-image-2.6-flare') + ' · Quality: ' + (qualityEl.value || 'medium');
        }
        if (composedEl) composedEl.value = prompt || '';
        renderCurrentBuild();
    }

    /** Ask the server for a look from the current loadout. Resolves to { ok: true, data } or { ok: false, error }. */
    async function requestGeneration() {
        const prompt = getFinalPrompt();
        if (!prompt) return { ok: false, error: 'Set at least one loadout slot to a gear type other than None.' };
        const qualityEl = document.getElementById('bp-gen-quality');
        const modelSelectEl = document.getElementById('bp-gen-model');
        try {
            let image = await getPortraitAsBase64();
            if (image) image = await compressImageDataUrl(image, 1024);
            const xp = getTotalXp();
            const seedStr = ((state.character && state.character.name) || 'Character').trim() + String(xp);
            const body = {
                prompt,
                model: modelSelectEl ? modelSelectEl.value : 'gpt-image-2.6-flare',
                size: '1024x1536',
                quality: qualityEl ? qualityEl.value : 'medium',
                seed: hashSeed(seedStr)
            };
            if (image) body.image = image;
            const res = await fetch('/api/generate-image', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                const code = data.details || '';
                const isBilling = code === 'billing_hard_limit_reached' || (data.error && /billing|limit|quota/i.test(data.error));
                console.error('generate-image failed', res.status, { error: data.error, details: data.details, full: data });
                return {
                    ok: false,
                    error: isBilling
                        ? 'OpenAI billing limit reached. Add a payment method or increase your limit at platform.openai.com/account/billing.'
                        : (data.error || res.statusText || 'Request failed') + (code ? ' (' + code + ')' : '')
                };
            }
            if (!data.imageUrl) return { ok: false, error: 'The server sent no image.' };
            return { ok: true, data };
        } catch (e) {
            return { ok: false, error: 'Network error: ' + (e.message || 'failed') };
        }
    }

    /**
     * Save a generated look to the gallery. It is tied to the given XP log entry (the walkthrough passes its own),
     * or else to the latest one. Level and XP are those at that entry. Returns the new gallery entry.
     */
    function addGeneratedToGallery(result, xpLogId) {
        const chosen = xpLogId ? (state.xpLog || []).find(e => e.id === xpLogId) : null;
        const latest = chosen || getLatestXpLogEntry();
        const node = latest ? getTimelineEntries().find(n => n.entry.id === latest.id) : null;
        const totalXp = node ? node.total : getTotalXp();
        const entry = {
            id: galleryEntryId(),
            imageUrl: result.imageUrl,
            promptUsed: result.promptUsed,
            model: result.model,
            size: result.size,
            quality: result.quality,
            createdAt: result.createdAt || new Date().toISOString(),
            xpLogId: latest ? latest.id : '',
            logDate: latest ? latest.date : todayIso(),
            level: getLevelFromXp(totalXp),
            xp: totalXp
        };
        state.gallery.push(entry);
        saveState();
        renderGallery();
        return entry;
    }

    function bindGenerateLook() {
        const btn = document.getElementById('bp-gen-generate-look');
        const qualityEl = document.getElementById('bp-gen-quality');
        const modelSelectEl = document.getElementById('bp-gen-model');
        const resultWrap = document.getElementById('bp-gen-result-wrap');
        const resultStatus = document.getElementById('bp-gen-result-status');
        const resultImageWrap = document.getElementById('bp-gen-result-image-wrap');
        const resultActions = document.getElementById('bp-gen-result-actions');
        const setPortraitBtn = document.getElementById('bp-gen-set-portrait');

        function setLoading(loading) {
            if (btn) btn.disabled = loading;
            if (resultWrap) {
                resultWrap.classList.remove('bp-gen-result-hidden');
                resultWrap.classList.add('bp-gen-result-visible');
            }
            if (resultStatus) { resultStatus.style.color = ''; resultStatus.textContent = loading ? 'Generating image…' : ''; }
            if (loading) {
                if (resultImageWrap) resultImageWrap.innerHTML = '';
                if (resultActions) {
                    resultActions.classList.add('bp-gen-result-hidden');
                    resultActions.classList.remove('bp-gen-result-visible');
                }
            }
        }

        function renderGenResult(data) {
            lastGenResult = data;
            if (!resultImageWrap || !data || !data.imageUrl) return;
            resultImageWrap.innerHTML = '';
            const img = document.createElement('img');
            img.alt = 'Generated image';
            img.className = 'bp-gen-result-img';
            const src = resolveImageUrl(data.imageUrl);
            img.onload = () => {
                if (resultStatus) resultStatus.textContent = 'Done. Saved to gallery. Set as portrait below.';
                if (resultActions) {
                    resultActions.classList.remove('bp-gen-result-hidden');
                    resultActions.classList.add('bp-gen-result-visible');
                }
                if (resultWrap) resultWrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            };
            img.onerror = () => {
                if (resultStatus) {
                    resultStatus.textContent = 'Image failed to load. src: ' + (src ? src.slice(0, 80) + '…' : 'empty');
                    resultStatus.style.color = 'var(--error)';
                }
                if (resultActions) {
                    resultActions.classList.add('bp-gen-result-hidden');
                    resultActions.classList.remove('bp-gen-result-visible');
                }
            };
            function openResultLightbox() { openLightbox(src); }
            img.addEventListener('click', openResultLightbox);
            img.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openResultLightbox();
                }
            });
            img.setAttribute('role', 'button');
            img.setAttribute('tabindex', '0');
            img.setAttribute('aria-label', 'View full size');
            resultImageWrap.appendChild(img);
            img.src = src;
        }

        function showResult(result) {
            lastGenResult = result;
            if (resultStatus) resultStatus.textContent = 'Generated. Loading image…';
            if (resultStatus) resultStatus.style.color = '';
            if (resultWrap) {
                resultWrap.classList.remove('bp-gen-result-hidden');
                resultWrap.classList.add('bp-gen-result-visible');
            }
            if (result?.imageUrl) {
                const entry = addGeneratedToGallery(result);
                lastGenResult = { ...result, galleryId: entry.id };
            }
            if (resultImageWrap && result.imageUrl) renderGenResult(lastGenResult);
            updateResultCompareButton();
        }

        function showError(msg) {
            lastGenResult = null;
            if (resultStatus) {
                resultStatus.textContent = msg;
                resultStatus.style.color = 'var(--error)';
            }
            if (resultImageWrap) resultImageWrap.innerHTML = '';
            if (resultActions) {
                resultActions.classList.add('bp-gen-result-hidden');
                resultActions.classList.remove('bp-gen-result-visible');
            }
        }

        if (btn) {
            btn.addEventListener('click', async () => {
                setLoading(true);
                const outcome = await requestGeneration();
                setLoading(false);
                if (outcome.ok) showResult(outcome.data);
                else showError(outcome.error);
            });
        }

        if (setPortraitBtn) {
            setPortraitBtn.addEventListener('click', () => {
                if (!lastGenResult) return;
                state.character.portraitUrl = lastGenResult.imageUrl;
                state.character.portraitDataUrl = '';
                saveState();
                renderHeroPortrait();
                renderGeneratePreview();
            });
        }
        const compareBtn = document.getElementById('bp-gen-compare');
        if (compareBtn) {
            compareBtn.addEventListener('click', () => {
                if (lastGenResult && lastGenResult.galleryId) openComparePair(getComparePair('img:' + lastGenResult.galleryId));
            });
        }
        if (qualityEl) qualityEl.addEventListener('change', renderGeneratePreview);
        if (modelSelectEl) modelSelectEl.addEventListener('change', renderGeneratePreview);
    }

    function compressImageDataUrl(dataUrl, maxSize) {
        maxSize = maxSize || 800;
        return new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
                let w = img.width, h = img.height;
                if (w > maxSize || h > maxSize) {
                    if (w > h) { h = Math.round(h * maxSize / w); w = maxSize; }
                    else { w = Math.round(w * maxSize / h); h = maxSize; }
                }
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                if (!ctx) { resolve(dataUrl); return; }
                ctx.drawImage(img, 0, 0, w, h);
                try {
                    resolve(canvas.toDataURL('image/jpeg', 0.85));
                } catch (_) {
                    resolve(dataUrl);
                }
            };
            img.onerror = () => resolve(dataUrl);
            img.src = dataUrl;
        });
    }

    function galleryEntryId() {
        return 'g' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    }

    // --- Post-adventure flow: XP, then unlocks, then a new look ---

    const flowState = { entryId: '', images: [], originalMaterials: null, busy: false };

    function showFlowStep(n) {
        [1, 2, 3].forEach(i => {
            const step = document.getElementById('bp-flow-step-' + i);
            if (step) step.classList.toggle('is-hidden', i !== n);
            const dot = document.querySelector('[data-flow-dot="' + i + '"]');
            if (dot) {
                dot.classList.toggle('is-current', i === n);
                dot.classList.toggle('is-done', i < n);
            }
        });
    }

    function openFlow() {
        const el = document.getElementById('bp-flow');
        if (!el || isTabLocked('dashboard')) return;
        flowState.entryId = '';
        flowState.images = [];
        flowState.originalMaterials = null;
        document.getElementById('bp-flow-xp').value = '';
        document.getElementById('bp-flow-date').value = todayIso();
        document.getElementById('bp-flow-name').value = '';
        const err = document.getElementById('bp-flow-xp-error');
        err.textContent = '';
        err.classList.add('is-hidden');
        showFlowStep(1);
        el.classList.add('bp-reveal-open');
        el.setAttribute('aria-hidden', 'false');
        setTimeout(() => document.getElementById('bp-flow-xp').focus(), 50);
    }

    function closeFlow() {
        const el = document.getElementById('bp-flow');
        if (!el) return;
        el.classList.remove('bp-reveal-open');
        el.setAttribute('aria-hidden', 'true');
    }

    function setFlowEquip(on) {
        const newest = getLoadoutMaterials().slice(-1)[0];
        const slots = state.look?.slots || [];
        if (!flowState.originalMaterials) flowState.originalMaterials = slots.map(sl => sl.material);
        slots.forEach((sl, i) => {
            if ((sl.gearType || '') === 'None') return;
            sl.material = on ? newest : flowState.originalMaterials[i];
        });
        saveState();
        renderLoadout();
        renderGeneratePreview();
        renderBuildChipsInto(document.getElementById('bp-flow-build'));
    }

    function showFlowUnlocks(message, unlocked) {
        document.getElementById('bp-flow-xp-msg').textContent = message;
        const list = document.getElementById('bp-flow-unlocks');
        const none = document.getElementById('bp-flow-no-unlocks');
        if (unlocked.length) {
            renderUnlockList(list, unlocked);
            list.classList.remove('is-hidden');
            none.classList.add('is-hidden');
        } else {
            list.innerHTML = '';
            list.classList.add('is-hidden');
            const next = getAllUnlockedSubTiers(getTotalXp())._nextUnlock;
            none.textContent = 'Nothing new unlocked this time.' + (next ? ' ' + next.need.toLocaleString() + ' XP to the next unlock.' : '');
            none.classList.remove('is-hidden');
        }
        // Offer the newest material on every slot, ticked when it was just unlocked.
        const newest = getLoadoutMaterials().slice(-1)[0];
        const slots = (state.look?.slots || []).filter(sl => (sl.gearType || '') !== 'None');
        const alreadyEquipped = slots.length > 0 && slots.every(sl => (sl.material || '') === newest);
        const wrap = document.getElementById('bp-flow-equip-wrap');
        const box = document.getElementById('bp-flow-equip');
        document.getElementById('bp-flow-equip-label').textContent = 'Equip ' + newest + ' on all slots';
        wrap.classList.toggle('is-hidden', !newest || alreadyEquipped || slots.length === 0);
        flowState.originalMaterials = null;
        box.checked = !wrap.classList.contains('is-hidden') && unlocked.some(u => u.isNew && u.material === newest);
        if (box.checked) setFlowEquip(true);
        renderBuildChipsInto(document.getElementById('bp-flow-build'));
        showFlowStep(2);
        setTimeout(() => document.getElementById('bp-flow-generate').focus(), 50);
    }

    function renderFlowImages() {
        const wrap = document.getElementById('bp-flow-gen-images');
        if (!wrap) return;
        const mine = flowState.images.map(id => (state.gallery || []).find(g => g.id === id)).filter(Boolean);
        wrap.innerHTML = '';
        mine.forEach(g => {
            const siblings = state.gallery.filter(x => x.xpLogId && x.xpLogId === g.xpLogId);
            wrap.appendChild(canFeature(g) ? makeFeaturableThumb(g, 'New look', siblings) : makeTimelineThumb(g, 'New look'));
        });
        const hint = document.getElementById('bp-flow-gen-hint');
        if (hint) hint.classList.toggle('is-hidden', mine.length < 2);
        const pair = flowState.entryId ? getComparePair('node:' + flowState.entryId) : null;
        const cmp = document.getElementById('bp-flow-compare');
        if (cmp) cmp.classList.toggle('is-hidden', !pair || flowState.busy);
        const portrait = document.getElementById('bp-flow-portrait');
        if (portrait) portrait.classList.toggle('is-hidden', mine.length === 0 || flowState.busy);
    }

    async function runFlowGeneration() {
        if (flowState.busy) return;
        flowState.busy = true;
        showFlowStep(3);
        const status = document.getElementById('bp-flow-gen-status');
        const again = document.getElementById('bp-flow-again');
        status.style.color = '';
        status.textContent = 'Generating the new look. This can take up to a minute.';
        again.disabled = true;
        renderFlowImages();
        const outcome = await requestGeneration();
        flowState.busy = false;
        again.disabled = false;
        if (outcome.ok) {
            const entry = addGeneratedToGallery(outcome.data, flowState.entryId);
            flowState.images.push(entry.id);
            status.textContent = flowState.images.length > 1 ? 'Another look is ready.' : 'The new look is ready. It\'s saved in the gallery.';
        } else {
            status.textContent = outcome.error;
            status.style.color = 'var(--error)';
        }
        renderFlowImages();
    }

    function bindFlow() {
        const el = document.getElementById('bp-flow');
        const openBtn = document.getElementById('bp-flow-open');
        const form = document.getElementById('bp-flow-step-1');
        if (!el || !form) return;
        if (openBtn) openBtn.addEventListener('click', openFlow);
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            const xpEl = document.getElementById('bp-flow-xp');
            const dateEl = document.getElementById('bp-flow-date');
            const err = document.getElementById('bp-flow-xp-error');
            const xp = parseInt(xpEl.value, 10);
            const fail = (msg, field) => { err.textContent = msg; err.classList.remove('is-hidden'); field.focus(); };
            if (isNaN(xp) || xp <= 0 || String(xp) !== xpEl.value.trim()) return fail('Enter the XP as a whole number above 0.', xpEl);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(dateEl.value)) return fail('Pick a date.', dateEl);
            err.classList.add('is-hidden');
            const result = logXpEntry({ xp, date: dateEl.value, name: document.getElementById('bp-flow-name').value.trim(), note: '' });
            flowState.entryId = result.entryId;
            showXpMessage(result.message, false);
            showFlowUnlocks(result.message, result.unlocked);
        });
        document.getElementById('bp-flow-equip').addEventListener('change', (e) => setFlowEquip(e.target.checked));
        el.addEventListener('click', (e) => {
            if (e.target.closest('#bp-flow-close')) { closeFlow(); return; }
            if (e.target.closest('#bp-flow-generate') || e.target.closest('#bp-flow-again')) { runFlowGeneration(); return; }
            if (e.target.closest('#bp-flow-skip') || e.target.closest('#bp-flow-finish')) {
                closeFlow();
                switchToTab('timeline');
                return;
            }
            if (e.target.closest('#bp-flow-compare')) {
                openComparePair(getComparePair('node:' + flowState.entryId));
                return;
            }
            if (e.target.closest('#bp-flow-portrait')) {
                const mine = (state.gallery || []).filter(g => g.xpLogId === flowState.entryId);
                const pick = getFeaturedImage(mine);
                if (!pick) return;
                state.character.portraitUrl = pick.imageUrl || '';
                state.character.portraitDataUrl = pick.dataUrl || '';
                saveState();
                renderHeroPortrait();
                renderGeneratePreview();
                document.getElementById('bp-flow-gen-status').textContent = 'Display portrait updated. The reference portrait is unchanged.';
                return;
            }
            const star = e.target.closest('[data-feature-id]');
            if (star) { toggleFeatured(star.getAttribute('data-feature-id')); return; }
            const thumb = e.target.closest('[data-timeline-src]');
            if (thumb && thumb.getAttribute('data-timeline-src')) openLightbox(thumb.getAttribute('data-timeline-src'));
        });
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape' || !el.classList.contains('bp-reveal-open')) return;
            // Runs before the lightbox's own handler, so Escape on an open image closes just the image.
            const lightboxOpen = document.getElementById('bp-lightbox')?.classList.contains('bp-lightbox-open');
            if (!lightboxOpen) closeFlow();
        }, true);
    }

    // --- Evolution timeline ---

    /** XP log oldest first (starting XP, then by date, then the order added), with the running total and level after each entry. */
    function getTimelineEntries() {
        const ordered = (state.xpLog || [])
            .map((e, i) => ({ e, i }))
            .sort((a, b) => ((b.e.kind === 'start') - (a.e.kind === 'start')) || a.e.date.localeCompare(b.e.date) || (a.i - b.i))
            .map(x => x.e);
        let running = state.passXp;
        let prevLevel = null;
        return ordered.map(e => {
            running += e.xp;
            const level = getLevelFromXp(running);
            const node = { entry: e, total: running, level, material: getThemeForLevelTier(level, 0), levelUp: prevLevel != null && level > prevLevel, images: [] };
            prevLevel = level;
            return node;
        });
    }

    function getGallerySrc(entry) {
        const raw = entry.dataUrl || entry.imageUrl;
        return raw ? resolveImageUrl(raw) : '';
    }

    function makeTimelineThumb(galleryEntry, label) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'bp-timeline-thumb';
        btn.setAttribute('data-timeline-src', getGallerySrc(galleryEntry));
        btn.setAttribute('aria-label', 'View full size' + (label ? ': ' + label : ''));
        const img = document.createElement('img');
        img.src = getGallerySrc(galleryEntry);
        img.alt = label || 'Generated look';
        img.loading = 'lazy';
        btn.appendChild(img);
        return btn;
    }

    /** XP log nodes with their looks attached, plus looks made before the log (or whose entry was deleted). */
    function getTimelineData() {
        const nodes = getTimelineEntries();
        const byId = {};
        nodes.forEach(n => { byId[n.entry.id] = n; });
        const earlier = [];
        const byTime = (a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
        [...(state.gallery || [])].sort(byTime).forEach(g => {
            const node = g.xpLogId ? byId[g.xpLogId] : null;
            if (node) node.images.push(g);
            else earlier.push(g);
        });
        return { nodes, earlier };
    }

    // --- Featured looks ---

    /** The look that stands for an adventure: the one starred, else the newest. */
    function getFeaturedImage(images) {
        if (!images || !images.length) return null;
        return images.find(g => g.featured) || images[images.length - 1];
    }

    /** A look can be featured only when it belongs to an XP log entry that still exists. */
    function canFeature(entry) {
        return !!(entry && entry.xpLogId && (state.xpLog || []).some(e => e.id === entry.xpLogId));
    }

    /** Star a look as its adventure's featured one (only one per adventure), or unstar it. */
    function toggleFeatured(galleryId) {
        const entry = (state.gallery || []).find(g => g.id === galleryId);
        if (!canFeature(entry)) return;
        const makeFeatured = !entry.featured;
        state.gallery.forEach(g => { if (g.xpLogId === entry.xpLogId) delete g.featured; });
        if (makeFeatured) entry.featured = true;
        saveState();
        renderGallery();
        renderFlowImages();
    }

    function makeFeatureButton(entry, siblings) {
        const featured = getFeaturedImage(siblings) === entry;
        const explicit = !!entry.featured;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'bp-feature-btn' + (featured ? ' is-featured' : '');
        b.setAttribute('data-feature-id', entry.id);
        b.setAttribute('aria-pressed', explicit ? 'true' : 'false');
        b.textContent = featured ? '\u2605' : '\u2606';
        b.title = explicit ? 'Featured look for this adventure (click to unstar)'
            : featured ? 'Shown for this adventure because it is the newest. Click to keep it featured.'
            : 'Make this the featured look for this adventure';
        b.setAttribute('aria-label', b.title);
        return b;
    }

    function makeFeaturableThumb(entry, label, siblings) {
        const wrap = document.createElement('div');
        wrap.className = 'bp-thumb-wrap';
        wrap.appendChild(makeTimelineThumb(entry, label));
        if (siblings.length > 1 || entry.featured) wrap.appendChild(makeFeatureButton(entry, siblings));
        return wrap;
    }

    // --- Before / after ---

    /**
     * Points in time that have a look, oldest first: each look from before the XP log on its own,
     * then each XP entry with looks (shown by its featured look).
     */
    function getLookGroups() {
        const { nodes, earlier } = getTimelineData();
        const groups = earlier.map(g => ({ key: 'g:' + g.id, images: [g], label: getGalleryCaption(g) || 'Earlier look' }));
        nodes.forEach(n => {
            if (!n.images.length) return;
            groups.push({ key: 'node:' + n.entry.id, images: n.images, label: 'Level ' + n.level + ' \u00b7 ' + (n.entry.name || formatLogDate(n.entry.date)) });
        });
        return groups;
    }

    /**
     * What to compare. key "node:<xpLogId>" compares that adventure's featured look with the one before;
     * key "img:<galleryId>" compares that exact look with the featured look of the adventure before its own;
     * key "g:<galleryId>" is a look from before the XP log (or whose entry was deleted), compared with the look before it.
     */
    function getComparePair(key) {
        const groups = getLookGroups();
        let idx = -1;
        let after = null;
        if (key.startsWith('node:') || key.startsWith('g:')) {
            idx = groups.findIndex(gr => gr.key === key);
            if (idx >= 0) after = getFeaturedImage(groups[idx].images);
        } else if (key.startsWith('img:')) {
            const id = key.slice(4);
            idx = groups.findIndex(gr => gr.images.some(g => g.id === id));
            if (idx >= 0) after = groups[idx].images.find(g => g.id === id);
        }
        if (idx <= 0 || !after) return null;
        const prev = groups[idx - 1];
        return { before: getFeaturedImage(prev.images), beforeLabel: prev.label, after, afterLabel: groups[idx].label };
    }

    function setCompareSplit(pct) {
        pct = Math.max(0, Math.min(100, pct));
        const after = document.getElementById('bp-compare-after');
        const divider = document.getElementById('bp-compare-divider');
        const range = document.getElementById('bp-compare-range');
        if (after) after.style.clipPath = 'inset(0 0 0 ' + pct + '%)';
        if (divider) divider.style.left = pct + '%';
        if (range && String(range.value) !== String(Math.round(pct))) range.value = Math.round(pct);
    }

    function openComparePair(pair) {
        const el = document.getElementById('bp-compare');
        if (!el || !pair) return;
        document.getElementById('bp-compare-before').src = getGallerySrc(pair.before);
        document.getElementById('bp-compare-after').src = getGallerySrc(pair.after);
        document.getElementById('bp-compare-label-before').textContent = 'Before: ' + pair.beforeLabel;
        document.getElementById('bp-compare-label-after').textContent = 'After: ' + pair.afterLabel;
        setCompareSplit(50);
        el.classList.add('bp-reveal-open');
        el.setAttribute('aria-hidden', 'false');
        setTimeout(() => { const r = document.getElementById('bp-compare-range'); if (r) r.focus(); }, 50);
    }

    function closeCompare() {
        const el = document.getElementById('bp-compare');
        if (!el) return;
        el.classList.remove('bp-reveal-open');
        el.setAttribute('aria-hidden', 'true');
    }

    function bindCompare() {
        const el = document.getElementById('bp-compare');
        const stage = document.getElementById('bp-compare-stage');
        const range = document.getElementById('bp-compare-range');
        if (!el || !stage || !range) return;
        range.addEventListener('input', () => setCompareSplit(parseFloat(range.value)));
        let dragging = false;
        const fromPointer = (e) => {
            const r = stage.getBoundingClientRect();
            if (r.width) setCompareSplit(((e.clientX - r.left) / r.width) * 100);
        };
        stage.addEventListener('pointerdown', (e) => { dragging = true; stage.setPointerCapture(e.pointerId); fromPointer(e); });
        stage.addEventListener('pointermove', (e) => { if (dragging) fromPointer(e); });
        stage.addEventListener('pointerup', () => { dragging = false; });
        stage.addEventListener('pointercancel', () => { dragging = false; });
        el.addEventListener('click', (e) => {
            if (e.target.closest('#bp-compare-close') || e.target.classList.contains('bp-reveal-backdrop')) closeCompare();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && el.classList.contains('bp-reveal-open')) {
                e.stopImmediatePropagation();
                closeCompare();
            }
        }, true);
    }

    /** Show "Compare with last adventure" under a Generate-tab result when there is a look before it. */
    function updateResultCompareButton() {
        const btn = document.getElementById('bp-gen-compare');
        if (!btn) return;
        const pair = lastGenResult && lastGenResult.galleryId ? getComparePair('img:' + lastGenResult.galleryId) : null;
        btn.classList.toggle('is-hidden', !pair);
    }

    function renderTimeline() {
        const strip = document.getElementById('bp-timeline-strip');
        const list = document.getElementById('bp-timeline');
        const empty = document.getElementById('bp-timeline-empty');
        if (!strip || !list) return;
        const { nodes, earlier } = getTimelineData();

        // At a glance: one look per point in time, oldest to newest.
        strip.innerHTML = '';
        const stripItems = [];
        earlier.forEach(g => stripItems.push({ image: g, label: g.level ? 'Level ' + g.level : 'Earlier', sub: getGalleryCaption(g).split(' \u00b7 ')[0] }));
        nodes.forEach(n => {
            if (n.images.length) stripItems.push({ image: getFeaturedImage(n.images), label: 'Level ' + n.level + ' \u00b7 ' + n.material, sub: n.entry.name || formatLogDate(n.entry.date) });
        });
        stripItems.forEach(it => {
            const fig = document.createElement('figure');
            fig.className = 'bp-timeline-strip-item';
            fig.appendChild(makeTimelineThumb(it.image, it.label));
            const cap = document.createElement('figcaption');
            const l1 = document.createElement('strong');
            l1.textContent = it.label;
            const l2 = document.createElement('span');
            l2.textContent = it.sub || '';
            cap.appendChild(l1);
            cap.appendChild(l2);
            fig.appendChild(cap);
            strip.appendChild(fig);
        });
        strip.classList.toggle('is-hidden', stripItems.length === 0);

        // Full timeline, oldest first.
        list.innerHTML = '';
        const addNode = (opts) => {
            const li = document.createElement('li');
            li.className = 'bp-timeline-node' + (opts.levelUp ? ' is-level-up' : '');
            const marker = document.createElement('span');
            marker.className = 'bp-timeline-marker';
            marker.setAttribute('aria-hidden', 'true');
            marker.textContent = opts.icon;
            const body = document.createElement('div');
            body.className = 'bp-timeline-body';
            const head = document.createElement('div');
            head.className = 'bp-timeline-head';
            const title = document.createElement('strong');
            title.textContent = opts.title;
            head.appendChild(title);
            if (opts.levelUp) {
                const badge = document.createElement('span');
                badge.className = 'bp-timeline-badge';
                badge.textContent = 'Level up';
                head.appendChild(badge);
            }
            body.appendChild(head);
            if (opts.meta) {
                const meta = document.createElement('div');
                meta.className = 'bp-timeline-meta';
                meta.textContent = opts.meta;
                body.appendChild(meta);
            }
            if (opts.note) {
                const note = document.createElement('div');
                note.className = 'bp-timeline-note';
                note.textContent = opts.note;
                body.appendChild(note);
            }
            if (opts.images.length) {
                const thumbs = document.createElement('div');
                thumbs.className = 'bp-timeline-thumbs';
                opts.images.forEach(g => thumbs.appendChild(opts.canFeature ? makeFeaturableThumb(g, opts.title, opts.images) : makeTimelineThumb(g, opts.title)));
                body.appendChild(thumbs);
            } else if (opts.emptyText) {
                const none = document.createElement('div');
                none.className = 'bp-timeline-none';
                none.textContent = opts.emptyText;
                body.appendChild(none);
            }
            if (opts.compareKey) {
                const cmp = document.createElement('button');
                cmp.type = 'button';
                cmp.className = 'btn-secondary bp-timeline-compare';
                cmp.textContent = 'Compare with previous';
                cmp.setAttribute('data-compare-key', opts.compareKey);
                body.appendChild(cmp);
            }
            li.appendChild(marker);
            li.appendChild(body);
            list.appendChild(li);
        };
        if (earlier.length) {
            addNode({ icon: '\ud83d\uddbc\ufe0f', title: 'Earlier looks', meta: 'Generated before the XP log, so not tied to an adventure.', images: earlier });
        }
        nodes.forEach(n => {
            const e = n.entry;
            const metaParts = [formatLogDate(e.date), e.kind === 'start' ? 'Starting XP ' + e.xp.toLocaleString() : '+' + e.xp.toLocaleString() + ' XP'];
            if (e.name) metaParts.push(e.name);
            addNode({
                icon: getThemeEmoji(n.material),
                title: 'Level ' + n.level + ' \u00b7 ' + n.material,
                levelUp: n.levelUp,
                meta: metaParts.join(' \u00b7 '),
                note: e.note,
                images: n.images,
                canFeature: true,
                compareKey: getComparePair('node:' + e.id) ? 'node:' + e.id : '',
                emptyText: 'No look generated for this one.'
            });
        });
        if (empty) empty.classList.toggle('is-hidden', nodes.length > 0 || earlier.length > 0);
    }

    function bindTimeline() {
        const panel = document.getElementById('bp-tab-timeline');
        if (!panel) return;
        panel.addEventListener('click', (e) => {
            const star = e.target.closest('[data-feature-id]');
            if (star) {
                toggleFeatured(star.getAttribute('data-feature-id'));
                return;
            }
            const cmp = e.target.closest('[data-compare-key]');
            if (cmp) {
                openComparePair(getComparePair(cmp.getAttribute('data-compare-key')));
                return;
            }
            const thumb = e.target.closest('[data-timeline-src]');
            if (thumb && thumb.getAttribute('data-timeline-src')) openLightbox(thumb.getAttribute('data-timeline-src'));
        });
    }

    /** "Dec 7, 2026 · Level 6 · The Drowned Temple" — from the linked XP log entry when it still exists. */
    function getGalleryCaption(entry) {
        const logEntry = entry.xpLogId ? (state.xpLog || []).find(e => e.id === entry.xpLogId) : null;
        const date = logEntry ? logEntry.date : (entry.logDate || (entry.createdAt ? String(entry.createdAt).slice(0, 10) : ''));
        const parts = [];
        if (date) parts.push(formatLogDate(date));
        if (entry.level) parts.push('Level ' + entry.level);
        if (logEntry && logEntry.name) parts.push(logEntry.name);
        return parts.join(' · ');
    }

    function makeGalleryButton(action, id, label, html, extraClass) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = extraClass || 'bp-icon-btn bp-icon-btn-sm';
        b.setAttribute('data-action', action);
        b.setAttribute('data-gallery-id', id);
        if (html) {
            b.innerHTML = html;
            b.setAttribute('aria-label', label);
            b.title = label;
        } else {
            b.textContent = label;
        }
        return b;
    }

    /** One look in the gallery: the image, then star, set portrait, download and delete. */
    function makeGalleryItem(entry, siblings) {
        const id = entry.id;
        const item = document.createElement('figure');
        item.className = 'bp-gallery-item';
        item.setAttribute('data-gallery-id', id);
        const src = getGallerySrc(entry);
        if (src) {
            const img = document.createElement('img');
            img.src = src;
            img.loading = 'lazy';
            img.alt = getGalleryCaption(entry) || 'Generated look';
            item.appendChild(img);
        } else {
            item.appendChild(document.createElement('div'));
        }
        const actions = document.createElement('figcaption');
        actions.className = 'bp-gallery-item-actions';
        if (canFeature(entry) && siblings.length > 1) {
            const isFeatured = getFeaturedImage(siblings) === entry;
            const label = entry.featured ? 'Featured look for this adventure (click to unstar)'
                : isFeatured ? 'Shown on the timeline because it is the newest for this adventure. Click to keep it featured.'
                : 'Make this the featured look for its adventure on the timeline';
            const star = makeGalleryButton('feature', id, label, isFeatured ? '\u2605' : '\u2606', 'bp-icon-btn bp-icon-btn-sm bp-gallery-star' + (isFeatured ? ' is-featured' : ''));
            star.setAttribute('aria-pressed', entry.featured ? 'true' : 'false');
            actions.appendChild(star);
        }
        actions.appendChild(makeGalleryButton('set-portrait', id, 'Set portrait', null, 'btn-secondary bp-gallery-portrait-btn'));
        actions.appendChild(makeGalleryButton('download', id, 'Download',
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>'));
        actions.appendChild(makeGalleryButton('delete', id, 'Delete',
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>'));
        item.appendChild(actions);
        return item;
    }

    /** The gallery, one group per adventure (newest first), with a compare button where there is a look before it. */
    function renderGallery() {
        const container = document.getElementById('bp-gallery');
        if (!container) return;
        (state.gallery || []).forEach(entry => { if (!entry.id) entry.id = galleryEntryId(); });
        container.innerHTML = '';
        const groups = getLookGroups();
        const nodesById = {};
        getTimelineEntries().forEach(n => { nodesById[n.entry.id] = n; });
        groups.slice().reverse().forEach(group => {
            const section = document.createElement('section');
            section.className = 'bp-gallery-group';
            const head = document.createElement('div');
            head.className = 'bp-gallery-group-head';
            const titleWrap = document.createElement('div');
            titleWrap.className = 'bp-gallery-group-title';
            const h = document.createElement('h2');
            const meta = document.createElement('span');
            meta.className = 'bp-gallery-group-meta';
            const count = group.images.length + (group.images.length === 1 ? ' look' : ' looks');
            if (group.key.startsWith('node:')) {
                const node = nodesById[group.key.slice(5)];
                h.textContent = node.entry.name || formatLogDate(node.entry.date);
                meta.textContent = [node.entry.name ? formatLogDate(node.entry.date) : '', 'Level ' + node.level + ' \u00b7 ' + node.material, count].filter(Boolean).join(' \u00b7 ');
            } else {
                h.textContent = group.label;
                meta.textContent = 'Before the XP log';
            }
            titleWrap.appendChild(h);
            titleWrap.appendChild(meta);
            head.appendChild(titleWrap);
            if (getComparePair(group.key)) {
                const cmp = document.createElement('button');
                cmp.type = 'button';
                cmp.className = 'btn-secondary';
                cmp.textContent = 'Compare with the look before';
                cmp.setAttribute('data-gallery-compare', group.key);
                head.appendChild(cmp);
            }
            section.appendChild(head);
            const grid = document.createElement('div');
            grid.className = 'bp-gallery-grid';
            group.images.slice().reverse().forEach(entry => grid.appendChild(makeGalleryItem(entry, group.images)));
            section.appendChild(grid);
            container.appendChild(section);
        });
        const total = (state.gallery || []).length;
        const sub = document.getElementById('bp-gallery-sub');
        if (sub) sub.textContent = total
            ? total + (total === 1 ? ' look' : ' looks') + ', newest first. Nothing is removed unless you delete it.'
            : 'Every generated look is saved here. Nothing is removed unless you delete it.';
        const empty = document.getElementById('bp-gallery-empty');
        if (empty) empty.classList.toggle('is-hidden', total > 0);
        const link = document.getElementById('bp-gen-gallery-link');
        if (link) link.textContent = total ? 'See all ' + total + (total === 1 ? ' look' : ' looks') + ' in the gallery' : 'Open the gallery';
        renderTimeline();
        updateResultCompareButton();
    }

    function handleGalleryAction(action, entryId) {
        const entry = (state.gallery || []).find(e => e.id === entryId);
        if (!entry) return;
        if (action === 'download') {
            const rawSrc = entry.dataUrl || entry.imageUrl;
            const href = rawSrc ? resolveImageUrl(rawSrc) : '';
            if (entry.dataUrl) {
                const a = document.createElement('a');
                a.href = entry.dataUrl;
                a.download = (entry.caption || 'battle-pass-image') + '.png';
                a.click();
            } else if (entry.imageUrl) {
                const a = document.createElement('a');
                a.href = resolveImageUrl(entry.imageUrl);
                a.download = (entry.promptUsed?.slice(0, 20) || 'generated') + '.png';
                a.target = '_blank';
                a.rel = 'noopener';
                a.click();
            }
        } else if (action === 'set-portrait') {
            if (entry.dataUrl) {
                state.character.portraitDataUrl = entry.dataUrl;
                state.character.portraitUrl = '';
            } else if (entry.imageUrl) {
                state.character.portraitUrl = entry.imageUrl;
                state.character.portraitDataUrl = '';
            }
            saveState();
            renderCharacterCard();
        } else if (action === 'feature') {
            toggleFeatured(entryId);
        } else if (action === 'delete') {
            if (!confirm('Delete this image from the gallery?')) return;
            state.gallery = state.gallery.filter(e => e.id !== entryId);
            saveState();
            renderGallery();
        }
    }

    function openLightbox(src) {
        const lightbox = document.getElementById('bp-lightbox');
        const imgEl = lightbox?.querySelector('.bp-lightbox-img');
        if (!lightbox || !imgEl) return;
        imgEl.src = src;
        lightbox.classList.add('bp-lightbox-open');
        lightbox.setAttribute('aria-hidden', 'false');
    }

    function closeLightbox() {
        const lightbox = document.getElementById('bp-lightbox');
        const imgEl = lightbox?.querySelector('.bp-lightbox-img');
        if (!lightbox || !imgEl) return;
        lightbox.classList.remove('bp-lightbox-open');
        lightbox.setAttribute('aria-hidden', 'true');
        imgEl.removeAttribute('src');
    }

    function bindLightbox() {
        const lightbox = document.getElementById('bp-lightbox');
        if (!lightbox) return;
        const closeBtn = lightbox.querySelector('.bp-lightbox-close');
        const backdrop = lightbox.querySelector('.bp-lightbox-backdrop');
        if (closeBtn) closeBtn.addEventListener('click', closeLightbox);
        if (backdrop) backdrop.addEventListener('click', closeLightbox);
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && lightbox.classList.contains('bp-lightbox-open')) {
                closeLightbox();
            }
        });
    }

    function bindGalleryAdd() {
        const galleryEl = document.getElementById('bp-gallery');
        if (galleryEl) {
            galleryEl.addEventListener('click', (e) => {
                const btn = e.target.closest('button[data-action][data-gallery-id]');
                if (btn) {
                    handleGalleryAction(btn.getAttribute('data-action'), btn.getAttribute('data-gallery-id'));
                    return;
                }
                const cmp = e.target.closest('button[data-gallery-compare]');
                if (cmp) {
                    openComparePair(getComparePair(cmp.getAttribute('data-gallery-compare')));
                    return;
                }
                const img = e.target.closest('.bp-gallery-item img');
                if (img && img.src) {
                    openLightbox(img.src);
                }
            });
        }
    }

    function bindLoadout() {
        const grid = document.getElementById('bp-loadout-grid');
        const resetBtn = document.getElementById('bp-loadout-reset');
        if (resetBtn) {
            resetBtn.addEventListener('click', () => {
                const defaults = getLoadoutDefaults().map(s => ({ ...s }));
                state.look = {
                    slots: defaults,
                    globalTier: 'T0',
                    slotTierOverride: [false, false, false, false]
                };
                saveState();
                renderLoadout();
                renderGeneratePreview();
            });
        }
        if (grid) {
            function updateSlot(idx, field, value) {
                if (isNaN(idx) || idx < 0 || idx > 3) return;
                if (!state.look) state.look = { slots: getLoadoutDefaults().map(s => ({ ...s })), globalTier: 'T0', slotTierOverride: [false, false, false, false] };
                while (state.look.slots.length <= idx) {
                    state.look.slots.push({ gearType: 'Accent', material: 'Leather', tier: 'T0' });
                }
                if (field === 'tier') {
                    if (!state.look.slotTierOverride) state.look.slotTierOverride = [false, false, false, false];
                    state.look.slotTierOverride = state.look.slotTierOverride.slice();
                    state.look.slotTierOverride[idx] = true;
                }
                state.look.slots[idx] = { ...state.look.slots[idx], [field]: value };
                if (field === 'material') {
                    const maxTier = getMaxUnlockedTierIndexForMaterial(value);
                    const currentTierIdx = tierToIndex(state.look.slots[idx].tier);
                    if (currentTierIdx > maxTier) state.look.slots[idx].tier = LOADOUT_TIERS[maxTier];
                }
                saveState();
                renderLoadout();
                renderGeneratePreview();
            }
            grid.addEventListener('change', (e) => {
                const sel = e.target.closest('select[data-action="set-gear"]');
                if (!sel) return;
                const idx = parseInt(sel.getAttribute('data-slot'), 10);
                updateSlot(idx, 'gearType', sel.value);
            });
            grid.addEventListener('click', (e) => {
                const matTrigger = e.target.closest('.bp-mat-dropdown-trigger');
                if (matTrigger) {
                    const dropdown = matTrigger.closest('.bp-mat-dropdown');
                    if (dropdown) {
                        const isOpen = dropdown.classList.toggle('bp-mat-dropdown-open');
                        matTrigger.setAttribute('aria-expanded', isOpen);
                        const panel = dropdown.querySelector('.bp-mat-dropdown-panel');
                        if (panel) panel.setAttribute('aria-hidden', !isOpen);
                        document.querySelectorAll('.bp-mat-dropdown').forEach(d => {
                            if (d !== dropdown) {
                                d.classList.remove('bp-mat-dropdown-open');
                                const t = d.querySelector('.bp-mat-dropdown-trigger');
                                if (t) t.setAttribute('aria-expanded', 'false');
                                const p = d.querySelector('.bp-mat-dropdown-panel');
                                if (p) p.setAttribute('aria-hidden', 'true');
                            }
                        });
                    }
                    e.stopPropagation();
                    return;
                }
                const btn = e.target.closest('[data-action="set-material"], [data-action="set-tier"]');
                if (btn && !btn.disabled) {
                    const action = btn.getAttribute('data-action');
                    const idx = parseInt(btn.getAttribute('data-slot'), 10);
                    const value = btn.getAttribute('data-value');
                    if (action === 'set-material') updateSlot(idx, 'material', value);
                    else if (action === 'set-tier') {
                        const slot = state.look?.slots?.[idx];
                        const slotMat = (slot?.material || 'Leather').trim() || 'Leather';
                        if (tierToIndex(value) <= getMaxUnlockedTierIndexForMaterial(slotMat)) updateSlot(idx, 'tier', value);
                    }
                    return;
                }
            });
        }
        document.addEventListener('click', (e) => {
            if (e.target.closest('.bp-mat-dropdown')) return;
            document.querySelectorAll('.bp-mat-dropdown').forEach(d => {
                d.classList.remove('bp-mat-dropdown-open');
                const t = d.querySelector('.bp-mat-dropdown-trigger');
                if (t) t.setAttribute('aria-expanded', 'false');
                const p = d.querySelector('.bp-mat-dropdown-panel');
                if (p) p.setAttribute('aria-hidden', 'true');
            });
        });
    }

    function resetEverything() {
        if (!confirm('Reset everything? This clears your character, XP, tiers, and gallery. This cannot be undone.')) return;
        try {
            localStorage.removeItem(STORAGE_KEY);
            localStorage.removeItem(SOUND_STORAGE_KEY);
        } catch (_) {}
        location.reload();
    }

    function bindReset() {
        const btn = document.getElementById('bp-reset-all');
        if (btn) btn.addEventListener('click', resetEverything);
    }

    function bindHeroPortrait() {
        const fileEl = document.getElementById('bp-hero-portrait-file');
        const wrap = document.getElementById('bp-hero-portrait-wrap');
        if (fileEl) {
            fileEl.addEventListener('change', (e) => {
                const f = e.target.files[0];
                if (!f) return;
                const r = new FileReader();
                r.onload = async () => {
                    let dataUrl = r.result;
                    dataUrl = await compressImageDataUrl(dataUrl, 800);
                    // An uploaded image is the original art: it becomes the reference, and the
                    // card shows it until a generated look is set as the display portrait.
                    state.character.referencePortraitDataUrl = dataUrl;
                    state.character.referencePortraitUrl = '';
                    state.character.portraitDataUrl = '';
                    state.character.portraitUrl = '';
                    saveState();
                    renderHeroPortrait();
                    renderGeneratePreview();
                };
                r.readAsDataURL(f);
                fileEl.value = '';
            });
        }
        const fromDisplayBtn = document.getElementById('bp-reference-from-display');
        if (fromDisplayBtn) {
            fromDisplayBtn.addEventListener('click', () => {
                const c = state.character;
                const displaySrc = getDisplayPortraitSrc();
                if (!displaySrc) return;
                if (!confirm('Use the current display portrait as the reference? Future looks will be generated from it.')) return;
                if (displaySrc.startsWith('data:')) {
                    c.referencePortraitDataUrl = displaySrc;
                    c.referencePortraitUrl = '';
                } else {
                    c.referencePortraitUrl = displaySrc;
                    c.referencePortraitDataUrl = '';
                }
                c.portraitDataUrl = '';
                c.portraitUrl = '';
                saveState();
                renderHeroPortrait();
                renderGeneratePreview();
            });
        }
        const clearRefBtn = document.getElementById('bp-reference-clear');
        if (clearRefBtn) {
            clearRefBtn.addEventListener('click', () => {
                if (!confirm('Remove the reference portrait? Looks will be generated from scratch until you add one.')) return;
                const c = state.character;
                // Keep it visible on the card if nothing else is shown there.
                if (!c.portraitDataUrl && !c.portraitUrl) {
                    c.portraitDataUrl = c.referencePortraitDataUrl || '';
                    c.portraitUrl = c.referencePortraitUrl || '';
                }
                c.referencePortraitDataUrl = '';
                c.referencePortraitUrl = '';
                saveState();
                renderHeroPortrait();
                renderGeneratePreview();
            });
        }
        function triggerUpload() {
            if (fileEl) fileEl.click();
        }
        if (wrap) {
            wrap.addEventListener('click', triggerUpload);
            wrap.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    triggerUpload();
                }
            });
        }
    }

    function init() {
        loadState();
        state.character.gearPool = state.character.gearPool || [];
        ensureUnlocks({ silent: true });
        reconcileLoadoutMaterials();
        saveState();
        renderDashboardHero();
        renderCharacterCard();
        bindHeroPortrait();
        bindXpAndMilestone();
        renderXpLog();
        bindTabs();
        bindTabNavButtons();
        bindCharacterForm();
        bindCatalog();
        bindLoadout();
        renderCatalog();
        renderLoadout();
        bindGenerateAndExport();
        bindGenerateLook();
        bindReset();
        bindLightbox();
        bindGalleryAdd();
        bindTimeline();
        bindUnlockReveal();
        bindCompare();
        bindFlow();
        renderGallery();
        updateGenerateButton();
        updateXpSectionCopy();
        updateTabsForXp();
    }

    init();
})();
