// ==UserScript==
// @name         DDB All-in-One Exporter
// @namespace    http://tampermonkey.net/
// @version      3.6.3
// @description  One panel for D&D Beyond exports: full Character JSON, Equipment Catalog (loot pool), My Inventory, Party Inventory, and Manage Spells. One JSON snapshot per export.
// @match        https://www.dndbeyond.com/characters/*
// @run-at       document-idle
// @grant        none
// @updateURL    https://raw.githubusercontent.com/dpill83/dnd-tools-hub/main/userscripts/ddb-all-in-one-exporter.user.js
// @downloadURL  https://raw.githubusercontent.com/dpill83/dnd-tools-hub/main/userscripts/ddb-all-in-one-exporter.user.js
// ==/UserScript==

/*
 * Combines:
 *   DDB Loot Pool Exporter v2.4      -> "Equipment Catalog" section
 *   DDB My Inventory Exporter v1.0   -> "My Inventory" section
 *   DDB Party Inventory Exporter v1.0 -> "Party Inventory" section
 *   DDB Spell Pool Exporter v1.7     -> "Spells" section
 *   dndbeyond-json-exporter v2       -> "Character" section (sheet-page export only)
 *
 * Each export downloads one JSON snapshot (Loot Forge / Spell Cards files removed in v3.2).
 * Each snapshot's metadata.scriptVersion now reports this script's version.
 * v3.4: Inventory exports also detect attunement from custom item Notes.
 * v3.5: The panel starts as a small draggable launcher and keeps its open or
 * closed state across an export. Its position is remembered.
 * v3.6.0: Sheet snapshots, inventory details and JSON-only spell grants.
 * v3.6.2: Capture final abilities, maximum HP, displayed movement and tools.
 * v3.6.3: Spell export appears only while the Spells tab or Manage Spells is open.
 * v3.6.1: Equipment Catalog selects every Add Items type filter before paging.
 * v3.5.1: Character and spell filenames include the character name and the
 * local export time. Spell export still runs when the only spells are
 * granted by items, feats, species, or features (no Manage Spells list).
 * Disable the standalone scripts before enabling this one.
 */

(function () {
    'use strict';

    const SCRIPT_VERSION = '3.6.3';
    const PANEL_ID = 'ddb-aio-exporter-panel';
    const COLLAPSE_KEY = 'ddb-aio-exporter-collapsed';
    const POSITION_KEY = 'ddb-aio-exporter-position';
    const LAUNCHER_SIZE = 36;
    const VIEWPORT_MARGIN = 8;
    const DICE_GAP = 8;

    // ============================================================
    // CORE (shared by every module)
    // ============================================================

    const state = {
        busy: false,
        aborted: false,
        job: null
    };

    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

    function throwIfAborted() {
        if (state.aborted) {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            throw err;
        }
    }

    function isAbortError(error) {
        return error && error.name === 'AbortError';
    }

    function normalizeText(text) {
        if (text == null) return null;
        const value = String(text)
            .replace(/ /g, ' ')
            .replace(/[ \t]+/g, ' ')
            .trim();
        return value || null;
    }

    function escapeRegex(text) {
        return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function slugify(text, fallback = 'item') {
        return String(text || '')
            .toLowerCase()
            .replace(/['’]/g, '')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '') || fallback;
    }

    function titleCase(value) {
        return String(value || '').replace(/\b\w/g, c => c.toUpperCase());
    }

    function emptyValue(value) {
        return !value || value === '--' || value === '—';
    }

    function shortSource(source) {
        if (!source) return null;
        const page = source.match(/^(.*?pg\.?\s*\d+)/i);
        if (page) return normalizeText(page[1]);
        const cut = source.split(/\.\s+(?=[A-Z“"])/)[0];
        return normalizeText(cut);
    }

    function sourceBook(source) {
        if (!source) return 'D&D Beyond';
        return source
            .replace(/,\s*(?:p|pp|pg)\.?\s*\d+(?:\s*[-–]\s*\d+)?\s*$/i, '')
            .trim() || 'D&D Beyond';
    }

    function makeId(ddbUrl, name, source, fallback = 'item') {
        if (ddbUrl) {
            try {
                return new URL(ddbUrl, location.origin).pathname;
            } catch {
                return ddbUrl;
            }
        }
        const base = slugify(name, fallback);
        const sourceKey = shortSource(source);
        const src = sourceKey ? slugify(sourceKey, fallback) : '';
        return src ? `${base}--${src}` : base;
    }

    function cleanUrl(link) {
        if (!link) return null;
        try {
            const url = new URL(link.href, location.origin);
            return `${url.origin}${url.pathname}`;
        } catch {
            return normalizeText(link.getAttribute('href'));
        }
    }

    function findLink(item, pathPattern) {
        const links = [...item.querySelectorAll('a[href]')];
        return links.find(link => {
            try {
                const path = new URL(link.href, location.origin).pathname;
                return pathPattern.test(path);
            } catch {
                return false;
            }
        }) || null;
    }

    function downloadJSON(data, filename) {
        const blob = new Blob(
            [JSON.stringify(data, null, 2)],
            { type: 'application/json;charset=utf-8' }
        );
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function today() {
        return new Date().toISOString().slice(0, 10);
    }

    function exportStamp(date = new Date()) {
        const pad = value => String(value).padStart(2, '0');
        const day = [
            date.getFullYear(),
            pad(date.getMonth() + 1),
            pad(date.getDate())
        ].join('-');
        const time = [
            pad(date.getHours()),
            pad(date.getMinutes()),
            pad(date.getSeconds())
        ].join('');
        return `${day}-${time}`;
    }

    function fileSafeName(name, fallback) {
        const cleaned = String(name || '')
            .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
        return cleaned || fallback;
    }

    // ------------------------------------------------------------
    // Character service (shared by Character + Spells)
    // ------------------------------------------------------------

    const CHARACTER_API = 'https://character-service.dndbeyond.com/character';
    const COBALT_URL = 'https://auth-service.dndbeyond.com/v1/cobalt-token';

    function characterIdFromUrl() {
        const match = location.pathname.match(/^\/characters\/(\d+)(?:\/|$)/);
        return match ? match[1] : null;
    }

    let cobaltToken = null;

    /**
     * Gets a short-lived bearer token using the existing D&D Beyond session.
     * Held in memory only; never stored, shown, or logged.
     */
    async function getCobaltToken(forceRefresh = false) {
        if (cobaltToken && !forceRefresh) return cobaltToken;
        cobaltToken = null;
        const response = await fetch(COBALT_URL, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' }
        });
        if (!response.ok) return null;
        const body = await response.json().catch(() => null);
        if (typeof body?.token === 'string' && body.token) {
            cobaltToken = body.token;
        }
        return cobaltToken;
    }

    function looksDenied(status, json) {
        return status === 401 || status === 403 ||
            /unauthorized|forbidden/i.test(
                `${json?.message ?? ''} ${json?.data?.serverMessage ?? ''}`
            );
    }

    /**
     * GET a character-service URL. Tries the session cookie first; if that is
     * refused, fetches a cobalt token and retries once with it.
     * Returns { ok, status, text, json, error }.
     */
    async function fetchCharacterService(url) {
        async function attempt(token) {
            const response = await fetch(url, {
                credentials: 'include',
                headers: token ? { Authorization: `Bearer ${token}` } : {}
            });
            const text = await response.text();
            let json = null;
            try { json = JSON.parse(text); } catch { /* handled by caller */ }
            return { status: response.status, text, json };
        }

        try {
            let result = await attempt(null);
            if (looksDenied(result.status, result.json)) {
                const token = await getCobaltToken(true);
                if (!token) {
                    return {
                        ok: false, ...result,
                        error: 'Sign in to D&D Beyond, reload the page, and try again.'
                    };
                }
                result = await attempt(token);
                if (looksDenied(result.status, result.json)) {
                    return {
                        ok: false, ...result,
                        error: 'D&D Beyond denied access. Check that this account can open the character.'
                    };
                }
            }
            if (result.status < 200 || result.status >= 300) {
                return { ok: false, ...result, error: `HTTP ${result.status}` };
            }
            return { ok: true, ...result, error: null };
        } catch (error) {
            return {
                ok: false, status: 0, text: null, json: null,
                error: error?.message || String(error)
            };
        }
    }

    // ------------------------------------------------------------
    // Item vocabulary (equipment + inventories)
    // ------------------------------------------------------------

    const SUBTITLE_KINDS =
        'weapon|armor|wondrous item|potion|ring|rod|scroll|staff|wand|adventuring gear|gear';
    const RARITY_WORDS =
        'artifact|legendary|very rare|uncommon|common|varies|rare';

    const WEAPON_TYPES = [
        'club', 'dagger', 'greatclub', 'handaxe', 'javelin', 'light hammer',
        'mace', 'quarterstaff', 'sickle', 'spear', 'crossbow', 'dart',
        'shortbow', 'sling', 'battleaxe', 'flail', 'glaive', 'greataxe',
        'greatsword', 'halberd', 'lance', 'longsword', 'maul', 'morningstar',
        'pike', 'rapier', 'scimitar', 'shortsword', 'trident', 'war pick',
        'warhammer', 'whip', 'blowgun', 'longbow', 'net'
    ];

    const ARMOR_TERMS = [
        'light armor', 'medium armor', 'heavy armor', 'shield', 'plate',
        'chain mail', 'chain shirt', 'half plate', 'hide', 'leather',
        'padded', 'ring mail', 'scale mail', 'splint', 'studded leather'
    ];

    function isRarityWord(value) {
        return new RegExp(`^(?:${RARITY_WORDS})$`, 'i').test(value || '');
    }

    function rarityFromClassList(el) {
        if (!el) return null;
        const classes = [...el.classList].join(' ').toLowerCase();
        if (classes.includes('veryrare')) return 'Very Rare';
        if (classes.includes('legendary')) return 'Legendary';
        if (classes.includes('artifact')) return 'Artifact';
        if (classes.includes('uncommon')) return 'Uncommon';
        if (classes.includes('common')) return 'Common';
        if (classes.includes('rare')) return 'Rare';
        return null;
    }

    function rarityFromText(text) {
        if (!text) return null;
        const match = text.match(
            /\b(artifact|legendary|very rare|uncommon|common|varies|rare)\b/i
        );
        if (!match) return null;
        const map = {
            common: 'Common',
            uncommon: 'Uncommon',
            rare: 'Rare',
            'very rare': 'Very Rare',
            legendary: 'Legendary',
            artifact: 'Artifact',
            varies: 'Varies'
        };
        return map[match[1].toLowerCase()] || match[1];
    }

    function looksLikeItemSubtitle(line) {
        const text = normalizeText(line);
        if (!text || text.length > 120) return false;
        return new RegExp(
            `^(?:${SUBTITLE_KINDS})` +
            `(?:\\s*\\((?!(?:${RARITY_WORDS})\\b)[^)]+\\))?` +
            `\\s*,\\s*(?:${RARITY_WORDS})\\b`,
            'i'
        ).test(text);
    }

    function metadataMatches(metadata, terms) {
        return metadata.some(meta => {
            const value = meta.toLowerCase();
            return terms.some(term => value === term || value.includes(term));
        });
    }

    /**
     * Shared category logic. includeContainer adds the inventory-only
     * "container" mapping; the equipment shop never sets it.
     */
    function extractItemCategory(subtitle, metadata, includeContainer) {
        const value = (subtitle || '').toLowerCase();
        const fromSubtitle = [
            [/^weapon\b/, 'Weapon'],
            [/^armor\b/, 'Armor'],
            [/^wondrous item\b/, 'Wondrous Item'],
            [/^potion\b/, 'Potion'],
            [/^ring\b/, 'Ring'],
            [/^rod\b/, 'Rod'],
            [/^scroll\b/, 'Scroll'],
            [/^staff\b/, 'Staff'],
            [/^wand\b/, 'Wand'],
            [/^adventuring gear\b/, 'Adventuring Gear']
        ];
        for (const [pattern, category] of fromSubtitle) {
            if (pattern.test(value)) return category;
        }

        const combined = metadata.join(' ').toLowerCase();
        if (combined.includes('wondrous item')) return 'Wondrous Item';
        if (includeContainer && combined.includes('container')) {
            return 'Adventuring Gear';
        }

        const exact = {
            potion: 'Potion',
            ring: 'Ring',
            rod: 'Rod',
            scroll: 'Scroll',
            staff: 'Staff',
            wand: 'Wand',
            gear: 'Adventuring Gear'
        };
        if (includeContainer) exact.container = 'Adventuring Gear';
        for (const [key, category] of Object.entries(exact)) {
            if (metadata.some(v => v.toLowerCase() === key)) return category;
        }

        if (metadataMatches(metadata, WEAPON_TYPES)) return 'Weapon';
        if (metadataMatches(metadata, ARMOR_TERMS)) return 'Armor';
        return metadata[0] || 'Other';
    }

    function extractAttunement(subtitle) {
        return /requires attunement/i.test(subtitle || '');
    }

    function extractAttunementText(subtitle) {
        if (!subtitle || !/requires attunement/i.test(subtitle)) return null;
        const paren = subtitle.match(/\((requires attunement[^)]*)\)/i);
        if (paren) return normalizeText(paren[1]);
        const open = subtitle.match(/requires attunement.*$/i);
        return open ? normalizeText(open[0].replace(/[).]+$/, '')) : null;
    }

    function identity(data) {
        return {
            characterId: data?.id ?? characterIdFromUrl(),
            characterName: data?.name ?? null,
            campaignId: data?.campaign?.id ?? null,
            campaignName: data?.campaign?.name ?? null
        };
    }

    // Read rendered English sheet labels only. Never infer missing bonuses from base stats.
    function sheetSnapshot(text) {
        const sheet = (text || "").split(/Ability Scores\s*\n/i).pop()
            .split(/Defenses and Conditions|DDB Exporter v/i)[0].replace(/−/g, '-').replace(/\r/g, '');
        const number = pattern => {
            const value = sheet.match(pattern)?.[1];
            return value ? Number(value.replace(/\s/g, '')) : null;
        };
        const skills = {}, savingThrows = {};
        const rows = /^(STR|DEX|CON|INT|WIS|CHA)\s*\n(?:([A-Za-z ’'-]+)\n)?([+-]\s*\d+)\s*$/gm;
        for (const [, ability, skill, bonus] of sheet.matchAll(rows)) {
            const values = skill ? skills : savingThrows;
            values[skill?.trim() || ability] = Number(bonus.replace(/\s/g, ''));
        }
        const abilityScores = {}, abilityModifiers = {};
        const abilityRows = /^(STRENGTH|DEXTERITY|CONSTITUTION|INTELLIGENCE|WISDOM|CHARISMA)\s*\n([+-]\s*\d+)\s*\n(\d+)\s*$/gmi;
        for (const [, label, modifier, score] of sheet.matchAll(abilityRows)) {
            const key = label.slice(0, 3).toUpperCase();
            abilityScores[key] = Number(score);
            abilityModifiers[key] = Number(modifier.replace(/\s/g, ''));
        }
        const movement = sheet.match(/^Speed\s*\n([\s\S]*?)^SPEED\s*$/m)?.[1];
        const speeds = [...(movement || '').matchAll(/^([A-Z]+)\s+(\d+)\s+ft\./gm)]
            .map(([, type, feet]) => type + ' ' + feet + ' ft.');
        const result = {
            abilityScores, abilityModifiers,
            maxHitPoints: number(/^Max hit points\s+(\d+)/im),
            speeds: speeds.length ? speeds : null,
            tools: sheet.match(/^TOOLS\s*\n([^\n]+)\nLANGUAGES/m)?.[1].split(/,\s*/) ?? null,
            armorClass: number(/ARMOR\s+(\d+)\s+CLASS/i),
            initiative: number(/INITIATIVE\s+([+-]\s*\d+)/i),
            proficiencyBonus: number(/PROFICIENCY\s+([+-]\s*\d+)\s+BONUS/i),
            passivePerception: number(/(\d+)\s+PASSIVE PERCEPTION/i),
            passiveInvestigation: number(/(\d+)\s+PASSIVE INVESTIGATION/i),
            passiveInsight: number(/(\d+)\s+PASSIVE INSIGHT/i),
            skills, savingThrows,
            senses: sheet.match(/PASSIVE INSIGHT\s*\n([\s\S]*?)^SENSES\s*$/m)?.[1].trim().split(/\n/).filter(Boolean) ?? null,
            languages: sheet.match(/^LANGUAGES\s*\n([^\n]+)\nPROFICIENCIES/m)?.[1].split(/,\s*/) ?? null
        };
        result.missing = Object.keys(result).filter(key => result[key] == null);
        if (Object.keys(abilityScores).length < 6) result.missing.push('abilityScores', 'abilityModifiers');
        if (Object.keys(skills).length < 18) result.missing.push('skills');
        if (Object.keys(savingThrows).length < 6) result.missing.push('savingThrows');
        return result;
    }

    function inventorySnapshot(results, data, personal) {
        const used = new Set();
        return results.map(item => {
            const matches = personal ? (data?.inventory || []).filter(entry =>
                entry.definition?.name === item.name && !item.customized
            ) : [];
            const entry = matches.length === 1 && results.filter(row => row.name === item.name).length === 1
                ? matches[0] : null;
            const quantities = new Set(matches.map(match => match.quantity));
            const quantity = item.quantity ?? (quantities.size === 1 ? matches[0].quantity : null);
            const instanceId = item.instanceId ?? entry?.id ?? null;
            // Fallback IDs distinguish rows within this export only.
            let id = item.id;
            for (let n = 2; used.has(id); n++) id = item.id + '--' + n;
            used.add(id);
            return { ...item, id, instanceId, quantity };
        });
    }

    function downloadItemExport(results, errors, opts) {
        downloadJSON(
            {
                metadata: {
                    source: opts.sourceLabel,
                    ...opts.identity,
                    missingDescriptionCount: results.filter(item => !item.description).length,
                    ...(opts.identity ? { missingQuantityCount: results.filter(item => item.quantity == null).length } : {}),
                    scriptVersion: SCRIPT_VERSION,
                    exportedAt: new Date().toISOString(),
                    pageUrl: location.href,
                    itemCount: results.length,
                    errorCount: errors.length
                },
                items: results,
                errors
            },
            `${opts.snapshotPrefix}-${today()}.json`
        );
    }

    // ============================================================
    // MODULE: CHARACTER (was dndbeyond-json-exporter v2, sheet button)
    // ============================================================

    const characterModule = (() => {
        const LOG = 'DDB Character Export';

        async function exportCharacter(setLabel) {
            const id = characterIdFromUrl();
            if (!id) {
                alert('Open a character sheet first.');
                return;
            }
            setLabel('Downloading character...');
            const result = await fetchCharacterService(
                `${CHARACTER_API}/v5/character/${id}`
            );
            throwIfAborted();
            if (!result.ok) {
                console.error(`${LOG}: ${result.error}`);
                setLabel('✗ FAILED · SEE CONSOLE');
                alert(`Character export failed: ${result.error}`);
                return;
            }
            const json = result.json;
            if (json?.success !== true || !json.data || String(json.data.id) !== id) {
                console.error(`${LOG}: unexpected payload`, json);
                setLabel('✗ FAILED · SEE CONSOLE');
                alert('D&D Beyond did not return the requested character. No file was saved.');
                return;
            }
            if (characterIdFromUrl() !== id) throw new Error('Character changed during export');
            const name = json.data.name || id;
            const snapshot = sheetSnapshot(document.body.innerText);
            downloadJSON({
                ...json,
                metadata: {
                    ...json.metadata, source: 'D&D Beyond Character', scriptVersion: SCRIPT_VERSION,
                    exportedAt: new Date().toISOString(), ...identity(json.data)
                },
                sheetSnapshot: snapshot
            }, `ddb-character-${fileSafeName(name, id)}-${exportStamp()}.json`);
            setLabel(snapshot.missing.length ? 'EXPORTED · PARTIAL SHEET' : `✓ EXPORTED ${String(name).toUpperCase()}`);
            console.log(`${LOG}: saved ${name} (${id}).`);
        }

        return {
            id: 'character',
            title: 'Character',
            isAvailable: () => Boolean(characterIdFromUrl()),
            actions: [
                {
                    key: 'export',
                    label: 'EXPORT CHARACTER JSON',
                    color: '#2a4f8f',
                    run: exportCharacter
                }
            ]
        };
    })();

    // ============================================================
    // MODULE: EQUIPMENT SHOP (was Loot Pool Exporter v2.4)
    // ============================================================

    const equipmentModule = (() => {
        const LOG = 'DDB Exporter';

        const FIELD_NAMES = [
            'Proficient',
            'Attack Type',
            'Range',
            'Reach',
            'Damage',
            'Damage Type',
            'Weight',
            'Cost',
            'Properties',
            'Source'
        ];

        const STOP_LINES = [/^TAGS:?$/i, /^Amount to add$/i, /^ADD ITEM$/i];

        function getShop() {
            return document.querySelector('.ct-equipment-shop');
        }

        function getItems() {
            const shop = getShop();
            if (!shop) return [];
            return [...shop.querySelectorAll('.ct-equipment-shop__item')];
        }

        function getItemCount() {
            return getItems().length;
        }

        function getItemAt(index) {
            return getItems()[index] || null;
        }

        function isCollapsed(item) {
            return item.classList.contains('ddbc-collapsible--collapsed');
        }

        function getHeader(item) {
            return item.querySelector('.ddbc-collapsible__header');
        }

        const ITEM_TYPE_FILTERS = new Set([
            'ARMOR',
            'POTION',
            'RING',
            'ROD',
            'SCROLL',
            'STAFF',
            'WAND',
            'WEAPON',
            'WONDROUS',
            'OTHER GEAR'
        ]);

        function exactHeading(label) {
            const wanted = label.toLowerCase();
            return [...document.querySelectorAll('h1, h2, h3, h4, h5, div, span, p, button')]
                .find(el => {
                    if (el.closest(`#${PANEL_ID}`)) return false;
                    const text = normalizeText(el.textContent);
                    return text && text.toLowerCase() === wanted && text.length < 40;
                }) || null;
        }

        function typeFilterButtons() {
            const heading = exactHeading('Filter By Type');
            if (!heading) return [];
            const stop = exactHeading('Filter By Source Category');
            let node = heading.parentElement;
            for (let depth = 0; depth < 8 && node && node !== document.body; depth++) {
                const buttons = [...node.querySelectorAll('button')].filter(button => {
                    const label = normalizeText(button.textContent);
                    if (!label || !ITEM_TYPE_FILTERS.has(label.toUpperCase())) return false;
                    if (!(heading.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING)) {
                        return false;
                    }
                    if (stop && !(stop.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_PRECEDING)) {
                        return false;
                    }
                    return true;
                });
                if (buttons.length) return buttons;
                node = node.parentElement;
            }
            return [];
        }

        function filterIsOn(button) {
            const pressed = button.getAttribute('aria-pressed');
            if (pressed === 'true') return true;
            if (pressed === 'false') return false;
            const checked = button.getAttribute('aria-checked');
            if (checked === 'true') return true;
            if (checked === 'false') return false;
            const cls = `${button.className} ${button.parentElement?.className || ''}`;
            if (/\b(selected|active|is-selected|is-active)\b/i.test(cls) && !/inactive/i.test(cls)) {
                return true;
            }
            return null;
        }

        async function ensureAllTypeFilters(setLabel) {
            const first = typeFilterButtons();
            if (!first.length) return;
            console.log(`${LOG}: type filters`, first.map(button => ({
                label: normalizeText(button.textContent),
                className: String(button.className).slice(0, 160),
                pressed: button.getAttribute('aria-pressed'),
                on: filterIsOn(button)
            })));

            const turnedOn = new Set();
            for (let step = 0; step < ITEM_TYPE_FILTERS.size; step++) {
                throwIfAborted();
                const buttons = typeFilterButtons();
                if (!buttons.length) break;
                const states = buttons.map(filterIsOn);
                const anyKnown = states.some(state => state !== null);
                const listReady = getItemCount() > 0 || loadMoreState().status !== 'missing';
                if (!anyKnown && listReady && turnedOn.size === 0) break;

                const pending = buttons.find((button, index) => {
                    const label = normalizeText(button.textContent).toUpperCase();
                    if (turnedOn.has(label) || states[index] === true) return false;
                    return true;
                });
                if (!pending) break;

                setLabel('Selecting all item types...');
                const label = normalizeText(pending.textContent).toUpperCase();
                pending.click();
                turnedOn.add(label);
                await sleep(300);
            }

            if (!turnedOn.size) return;
            const start = Date.now();
            while (Date.now() - start < 8000) {
                throwIfAborted();
                if (getItemCount() > 0 || loadMoreState().status !== 'missing') return;
                await sleep(200);
            }
            console.warn(`${LOG}: Item list did not appear after selecting type filters.`);
        }

        function getLoadMoreButton() {
            const shop = getShop();
            const roots = [shop, shop?.closest('.ct-sidebar'), shop?.parentElement].filter(Boolean);
            for (const root of roots) {
                const button = [...root.querySelectorAll('button')].find(button =>
                    button.textContent.trim().toLowerCase() === 'load more'
                );
                if (button) return button;
            }
            return null;
        }

        function loadMoreState() {
            const button = getLoadMoreButton();
            if (!button) return { status: 'missing', button: null };
            if (button.disabled) return { status: 'disabled', button };
            return { status: 'enabled', button };
        }

        async function waitForExpanded(item, timeout = 4000) {
            const start = Date.now();
            while (Date.now() - start < timeout) {
                throwIfAborted();
                if (!isCollapsed(item)) {
                    await sleep(150);
                    return true;
                }
                await sleep(50);
            }
            return false;
        }

        // ---------- text parsing ----------

        function getRawLines(item) {
            return item.innerText
                .replace(/\r/g, '')
                .split('\n')
                .map(line => line.trim());
        }

        function getLines(item) {
            return getRawLines(item).filter(Boolean);
        }

        function isStopLine(line) {
            return STOP_LINES.some(pattern => pattern.test(line));
        }

        function isKnownField(line) {
            return FIELD_NAMES.some(field =>
                new RegExp(`^${escapeRegex(field)}\\s*:`, 'i').test(line)
            );
        }

        function stripEmbeddedFields(value) {
            if (!value) return value;
            let trimmed = value;
            for (const field of FIELD_NAMES) {
                trimmed = trimmed.replace(
                    new RegExp(`\\s+${escapeRegex(field)}\\s*:\\s*.*$`, 'i'),
                    ''
                );
            }
            return trimmed.trim();
        }

        function extractField(lines, fieldName) {
            const regex = new RegExp(
                `^${escapeRegex(fieldName)}\\s*:\\s*(.*)$`,
                'i'
            );
            const index = lines.findIndex(line => regex.test(line));
            if (index === -1) {
                return extractInlineField(lines, fieldName);
            }

            const match = lines[index].match(regex);
            const first = stripEmbeddedFields(match?.[1]?.trim() || '');
            if (!emptyValue(first)) {
                return normalizeText(first);
            }

            let i = index + 1;
            while (i < lines.length && !lines[i]) i++;
            if (i >= lines.length) return null;
            if (isKnownField(lines[i]) || isStopLine(lines[i])) return null;

            const value = normalizeText(stripEmbeddedFields(lines[i]));
            return emptyValue(value) ? null : value;
        }

        function extractInlineField(lines, fieldName) {
            const regex = new RegExp(
                `(?:^|\\s)${escapeRegex(fieldName)}\\s*:\\s*(.+)$`,
                'i'
            );
            for (const line of lines) {
                if (new RegExp(`^${escapeRegex(fieldName)}\\s*:`, 'i').test(line)) {
                    continue;
                }
                const match = line.match(regex);
                if (!match) continue;
                const value = normalizeText(stripEmbeddedFields(match[1]));
                if (!emptyValue(value)) return value;
            }
            return null;
        }

        function lastKnownFieldIndex(lines) {
            let last = -1;
            for (let i = 0; i < lines.length; i++) {
                if (isKnownField(lines[i])) last = i;
            }
            return last;
        }

        // ---------- name / subtitle / type ----------

        function extractName(item) {
            const nameElement = item.querySelector('[class*="styles_itemName"]');
            return nameElement
                ? normalizeText(nameElement.textContent)
                : null;
        }

        function extractDdbUrl(item) {
            return cleanUrl(findLink(item, /\/(equipment|magic-items)\//i));
        }

        function extractHeaderMetadata(item) {
            return [...item.querySelectorAll('.ddbc-collapsible__header-meta-item')]
                .map(el => normalizeText(el.textContent))
                .filter(Boolean);
        }

        function rarityFromClasses(item) {
            return rarityFromClassList(
                item.querySelector('[class*="styles_itemName"]')
            );
        }

        function subtitleFromDom(item) {
            const selectors = [
                '[class*="itemSnippet"]',
                '[class*="ItemSnippet"]',
                '[class*="itemType"]',
                '[class*="styles_type"]',
                '[class*="styles_subtitle"]'
            ];
            for (const selector of selectors) {
                const el = item.querySelector(selector);
                const text = normalizeText(el?.textContent);
                if (looksLikeItemSubtitle(text)) return text;
            }
            const header = getHeader(item);
            if (header) {
                for (const el of header.querySelectorAll('*')) {
                    const text = normalizeText(el.textContent);
                    if (looksLikeItemSubtitle(text)) return text;
                }
            }
            return null;
        }

        function headerDetailLines(lines) {
            const header = [];
            for (const line of lines) {
                if (
                    isKnownField(line) ||
                    isStopLine(line) ||
                    /^Source\s*:/i.test(line)
                ) {
                    break;
                }
                header.push(line);
                if (header.length >= 12) break;
            }
            return header;
        }

        function synthesizeSubtitle(item, metadata) {
            const rarity = rarityFromClasses(item);
            if (!rarity) return null;
            const rarityLower = rarity.toLowerCase();
            const kind = metadata.find(meta =>
                new RegExp(`^(?:${SUBTITLE_KINDS})$`, 'i').test(meta)
            );
            if (kind) return `${kind}, ${rarityLower}`;
            if (!metadata.length) return null;
            const specific = metadata[metadata.length - 1];
            if (metadataMatches(metadata, WEAPON_TYPES)) {
                return `Weapon (${specific.toLowerCase()}), ${rarityLower}`;
            }
            if (metadataMatches(metadata, ARMOR_TERMS)) {
                return `Armor (${specific.toLowerCase()}), ${rarityLower}`;
            }
            return `${specific}, ${rarityLower}`;
        }

        function extractSubtitle(item, lines, metadata) {
            const fromDom = subtitleFromDom(item);
            if (fromDom) return fromDom;
            const fromHeader = headerDetailLines(lines).find(looksLikeItemSubtitle);
            if (fromHeader) return fromHeader;
            return synthesizeSubtitle(item, metadata);
        }

        function extractRarity(item, subtitle) {
            return rarityFromText(subtitle) || rarityFromClasses(item);
        }

        function extractSpecificType(subtitle, metadata) {
            if (subtitle) {
                const parentheses = subtitle.match(/\(([^)]+)\)/);
                if (parentheses) {
                    let value = normalizeText(parentheses[1]) || '';
                    value = value.replace(/requires attunement.*$/i, '').trim();
                    if (value && !isRarityWord(value)) {
                        return titleCase(value);
                    }
                }
            }
            if (!metadata.length) return null;
            const candidate = metadata[metadata.length - 1];
            if (candidate && candidate.toLowerCase() !== 'gear') return candidate;
            return metadata[0] || null;
        }

        // ---------- description / source ----------

        function skipFieldValue(lines, start) {
            let i = start;
            while (i < lines.length && !lines[i]) i++;
            if (
                i < lines.length &&
                lines[i] &&
                !isKnownField(lines[i]) &&
                !isStopLine(lines[i])
            ) {
                i++;
            }
            return i;
        }

        function looksLikeSourceLine(line, nextLine) {
            if (!line) return false;
            if (/pg\.?\s*\d+/i.test(line)) return true;
            if (line.length > 90 || /[.!?]\s/.test(line)) return false;
            if (/guide|handbook|realms|manual|compendium|supplement/i.test(line)) {
                return true;
            }
            return Boolean(
                nextLine &&
                line.length <= 80 &&
                /^(you|this|while|when|the |a |an )/i.test(nextLine)
            );
        }

        function peelSourceFromDescription(source, description) {
            if (source || !description) {
                return { source, description };
            }
            const parts = description.split('\n');
            while (parts.length && !parts[0].trim()) parts.shift();
            if (!parts.length) return { source, description };
            const first = parts[0].trim();
            const rest = parts.slice(1);
            while (rest.length && !rest[0].trim()) rest.shift();
            const nextLine = rest[0] ? rest[0].trim() : '';
            if (!looksLikeSourceLine(first, nextLine)) {
                return { source, description };
            }
            return {
                source: first,
                description: rest.join('\n').trim() || null
            };
        }

        function extractDescription(item) {
            const lines = getRawLines(item);
            const sourceIndex = lines.findIndex(line => /^Source\s*:/i.test(line));
            let start;

            if (sourceIndex !== -1) {
                const inline = stripEmbeddedFields(
                    (lines[sourceIndex].match(/^Source\s*:\s*(.*)$/i) || [])[1]
                        ?.trim() || ''
                );
                start = emptyValue(inline)
                    ? skipFieldValue(lines, sourceIndex + 1)
                    : sourceIndex + 1;
            } else {
                const lastField = lastKnownFieldIndex(lines);
                if (lastField === -1) {
                    start = 0;
                } else {
                    const inline = stripEmbeddedFields(
                        (lines[lastField].match(/^[^:]+:\s*(.*)$/) || [])[1]
                            ?.trim() || ''
                    );
                    start = emptyValue(inline)
                        ? skipFieldValue(lines, lastField + 1)
                        : lastField + 1;
                }
            }

            while (start < lines.length && !lines[start]) start++;

            let end = lines.length;
            for (let i = start; i < lines.length; i++) {
                if (isStopLine(lines[i])) {
                    end = i;
                    break;
                }
            }

            const descriptionLines = lines.slice(start, end);
            while (descriptionLines.length && !descriptionLines[0]) {
                descriptionLines.shift();
            }
            while (
                descriptionLines.length &&
                !descriptionLines[descriptionLines.length - 1]
            ) {
                descriptionLines.pop();
            }
            if (!descriptionLines.length) return null;

            const cleaned = [];
            for (const line of descriptionLines) {
                if (!line) {
                    if (cleaned.length && cleaned[cleaned.length - 1] !== '') {
                        cleaned.push('');
                    }
                    continue;
                }
                if (isKnownField(line)) continue;
                cleaned.push(line);
            }

            return cleaned.join('\n').trim() || null;
        }

        function extractTags(item) {
            const lines = getLines(item);
            const tagsIndex = lines.findIndex(line => /^TAGS:?$/i.test(line));
            if (tagsIndex === -1) return [];

            const tags = [];
            for (let i = tagsIndex + 1; i < lines.length; i++) {
                const line = lines[i];
                if (isStopLine(line)) break;
                if (line && !/^[+-]?\d+$/.test(line)) tags.push(line);
            }
            return [...new Set(tags)];
        }

        function hasDetailBody(item) {
            const lines = getLines(item);
            return lines.some(line =>
                isKnownField(line) || /^TAGS:?$/i.test(line)
            );
        }

        function extractItem(item) {
            const rawLines = getRawLines(item);
            const lines = rawLines.filter(Boolean);
            const name = extractName(item);
            const metadata = extractHeaderMetadata(item);
            const subtitle = extractSubtitle(item, lines, metadata);
            const rarity = extractRarity(item, subtitle);
            const category = extractItemCategory(subtitle, metadata, false);
            const type = extractSpecificType(subtitle, metadata);
            let source = extractField(rawLines, 'Source');
            let description = extractDescription(item);
            const peeled = peelSourceFromDescription(source, description);
            source = peeled.source;
            description = peeled.description;
            const ddbUrl = extractDdbUrl(item);

            return {
                id: makeId(ddbUrl, name, source),
                name,
                category,
                type,
                rarity,
                requiresAttunement: extractAttunement(subtitle),
                attunement: extractAttunementText(subtitle),
                source,
                cost: extractField(rawLines, 'Cost'),
                weight: extractField(rawLines, 'Weight'),
                characterProficient: extractField(rawLines, 'Proficient'),
                attackType: extractField(rawLines, 'Attack Type'),
                range: extractField(rawLines, 'Range') ||
                    extractField(rawLines, 'Reach'),
                damage: extractField(rawLines, 'Damage'),
                damageType: extractField(rawLines, 'Damage Type'),
                properties: extractField(rawLines, 'Properties'),
                tags: extractTags(item),
                description,
                ddbUrl,
                ddbMetadata: metadata,
                ddbSubtitle: subtitle
            };
        }

        // ---------- load all ----------

        async function waitForCountIncrease(previousCount, timeout = 8000) {
            const start = Date.now();
            while (Date.now() - start < timeout) {
                throwIfAborted();
                if (getItemCount() > previousCount) return true;
                await sleep(200);
            }
            return false;
        }

        async function waitWhileDisabled(timeout = 8000) {
            const start = Date.now();
            while (Date.now() - start < timeout) {
                throwIfAborted();
                const s = loadMoreState();
                if (s.status !== 'disabled') return s;
                await sleep(250);
            }
            return loadMoreState();
        }

        async function loadAllItems(setLabel) {
            try {
                await ensureAllTypeFilters(setLabel);
                let previousCount = getItemCount();
                let stallClicks = 0;

                while (true) {
                    throwIfAborted();
                    let s = loadMoreState();

                    if (s.status === 'disabled') {
                        setLabel(`Loading... ${getItemCount()} items`);
                        s = await waitWhileDisabled();
                    }

                    if (s.status === 'missing') {
                        await sleep(1200);
                        throwIfAborted();
                        s = loadMoreState();
                        if (s.status === 'missing') break;
                        continue;
                    }

                    if (s.status === 'disabled') {
                        stallClicks += 1;
                        if (stallClicks >= 3) break;
                        continue;
                    }

                    setLabel(`Loading... ${getItemCount()} items`);
                    console.log(`${LOG}: ${getItemCount()} items loaded`);
                    s.button.click();

                    const grew = await waitForCountIncrease(previousCount);
                    if (grew) {
                        previousCount = getItemCount();
                        stallClicks = 0;
                        await sleep(400);
                        continue;
                    }

                    stallClicks += 1;
                    if (stallClicks >= 3) {
                        console.warn(`${LOG}: Load More stalled; stopping pagination.`);
                        break;
                    }
                }

                const total = getItemCount();
                setLabel(`✓ ${total} ITEMS LOADED`);
                console.log(`${LOG}: Finished. ${total} items loaded.`);
            } catch (error) {
                if (isAbortError(error)) {
                    setLabel(`Aborted · ${getItemCount()} items`);
                } else {
                    throw error;
                }
            }
        }

        // ---------- export ----------

        async function expandItemAt(index, visibleName) {
            for (let attempt = 1; attempt <= 3; attempt++) {
                throwIfAborted();
                const item = getItemAt(index);
                if (!item) {
                    throw new Error('Item node disappeared');
                }
                if (!isCollapsed(item) || hasDetailBody(item)) {
                    return item;
                }
                if (attempt > 1) {
                    console.log(`${LOG}: Retry ${attempt}/3 expanding ${visibleName}`);
                    await sleep(300);
                }
                item.scrollIntoView({ block: 'center', behavior: 'auto' });
                await sleep(150);
                const current = getItemAt(index) || item;
                const header = getHeader(current);
                if (!header) {
                    if (attempt === 3) {
                        throw new Error('Could not find item header');
                    }
                    continue;
                }
                header.click();
                const expanded = await waitForExpanded(getItemAt(index) || current);
                if (expanded) return getItemAt(index) || current;
            }
            throw new Error('Timed out expanding item');
        }

        const exportOpts = {
            logPrefix: LOG,
            sourceLabel: 'D&D Beyond Equipment Catalog',
            snapshotPrefix: 'ddb-loot-pool'
        };

        async function exportItems(setLabel) {
            if (loadMoreState().status === 'enabled') {
                alert(
                    'There are still more items available. Click LOAD ALL ITEMS first.'
                );
                return;
            }

            const total = getItemCount();
            if (!total) {
                alert('No D&D Beyond items were found.');
                return;
            }

            const results = [];
            const errors = [];

            try {
                for (let i = 0; i < getItemCount(); i++) {
                    throwIfAborted();
                    const item = getItemAt(i);
                    if (!item) {
                        errors.push({
                            name: `Item ${i + 1}`,
                            error: 'Item node disappeared'
                        });
                        continue;
                    }

                    const visibleName = extractName(item) || `Item ${i + 1}`;
                    setLabel(`Exporting ${i + 1}/${getItemCount()}`);
                    console.log(`${LOG}: ${i + 1}/${getItemCount()} - ${visibleName}`);

                    try {
                        await expandItemAt(i, visibleName);
                        const data = extractItem(getItemAt(i) || item);
                        results.push(data);
                        console.log('Extracted:', data);
                    } catch (error) {
                        if (isAbortError(error)) throw error;
                        console.error(`${LOG} failed on ${visibleName}:`, error);
                        errors.push({
                            name: visibleName,
                            error: error?.message || String(error)
                        });
                    }

                    await sleep(100);
                }

                downloadItemExport(results, errors, exportOpts);
                setLabel(`✓ EXPORTED ${results.length} ITEMS`);
                console.log(
                    `${LOG}: Export complete. ` +
                    `${results.length} items, ${errors.length} errors.`
                );
            } catch (error) {
                if (isAbortError(error)) {
                    if (results.length) downloadItemExport(results, errors, exportOpts);
                    setLabel(`Aborted · ${results.length} exported`);
                } else {
                    throw error;
                }
            }
        }

        return {
            id: 'equipment',
            title: 'Equipment Catalog',
            isAvailable: () => Boolean(getShop()) || typeFilterButtons().length > 0,
            actions: [
                { key: 'load', label: 'LOAD ALL ITEMS', color: '#b7282e', run: loadAllItems },
                { key: 'export', label: 'EXPORT ITEM CATALOG', color: '#246b39', run: exportItems }
            ]
        };
    })();

    // ============================================================
    // MODULE FACTORY: MY INVENTORY / PARTY INVENTORY
    // (was My Inventory Exporter v1.0 + Party Inventory Exporter v1.0;
    //  the two were identical apart from the heading they target)
    // ============================================================

    function makeInventoryModule(cfg) {
        const LOG = cfg.logPrefix;

        function getPane() {
            return document.querySelector('.ct-equipment-manage-pane');
        }

        function findHeading(pane) {
            if (!pane) return null;
            return [...pane.querySelectorAll('h2.ct-sidebar__subheading, h2')]
                .find(el => cfg.headingPattern.test(normalizeText(el.textContent) || '')) ||
                null;
        }

        function isAvailable() {
            return Boolean(findHeading(getPane()));
        }

        function getSectionNodes() {
            const pane = getPane();
            const heading = findHeading(pane);
            if (!pane || !heading) return [];

            const nodes = [];
            let node = heading.nextElementSibling;
            while (node) {
                if (
                    node.matches?.('h2') ||
                    node.classList?.contains('ct-sidebar__subheading')
                ) {
                    break;
                }
                nodes.push(node);
                node = node.nextElementSibling;
            }
            return nodes;
        }

        function getGroupCollapsibles() {
            return getSectionNodes().filter(el =>
                el.classList?.contains('ddbc-collapsible')
            );
        }

        function getGroupHeading(group) {
            const el = group.querySelector(
                ':scope > .ddbc-collapsible__header .ddbc-collapsible__heading'
            );
            return normalizeText(el?.textContent);
        }

        function stripCountSuffix(heading) {
            return normalizeText(
                String(heading || '').replace(/\s*\(\d+\)\s*$/, '')
            );
        }

        function getGroupName(group) {
            return stripCountSuffix(getGroupHeading(group));
        }

        function groupItemCount(group) {
            const heading = getGroupHeading(group) || '';
            const match = heading.match(/\((\d+)\)\s*$/);
            return match ? Number(match[1]) : null;
        }

        function isCollapsed(el) {
            return el.classList.contains('ddbc-collapsible--collapsed');
        }

        function getChevron(el) {
            return el.querySelector(
                ':scope > .ddbc-collapsible__header .ddbc-collapsible__header-status'
            ) || el.querySelector('.ddbc-collapsible__header-status');
        }

        function isContainerItem(item) {
            return item.classList.contains('ct-equipment-manage-pane__item--is-container');
        }

        function getItemEntries() {
            const entries = [];
            for (const group of getGroupCollapsibles()) {
                const groupName = getGroupName(group);
                const inventory = group.querySelector(
                    ':scope > .ddbc-collapsible__content .ct-equipment-manage-pane__inventory'
                ) || group.querySelector('.ct-equipment-manage-pane__inventory');
                if (!inventory) continue;

                for (const item of inventory.querySelectorAll(
                    ':scope > .ct-equipment-manage-pane__item'
                )) {
                    entries.push({
                        node: item,
                        groupName,
                        isContainer: isContainerItem(item)
                    });
                }
            }
            return entries;
        }

        // ---------- open groups / expand items ----------

        async function waitUntil(predicate, timeout = 4000) {
            const start = Date.now();
            while (Date.now() - start < timeout) {
                throwIfAborted();
                if (predicate()) {
                    await sleep(100);
                    return true;
                }
                await sleep(50);
            }
            return false;
        }

        async function openCollapsedGroups() {
            for (const group of getGroupCollapsibles()) {
                throwIfAborted();
                if (!isCollapsed(group)) continue;

                const count = groupItemCount(group);
                const chevron = getChevron(group);
                if (!chevron) continue;

                group.scrollIntoView({ block: 'center', behavior: 'auto' });
                await sleep(100);
                chevron.click();

                await waitUntil(() => {
                    if (!isCollapsed(group)) return true;
                    if (count === 0) return true;
                    return Boolean(
                        group.querySelector('.ct-equipment-manage-pane__inventory')
                    );
                });
                await sleep(150);
            }
        }

        function hasDetailBody(item) {
            if (item.querySelector('.ct-item-detail')) return true;
            const text = item.innerText || '';
            return /Weight|Source|Capacity|Tags|Damage|Cost/i.test(text);
        }

        async function expandItemNode(item, visibleName) {
            for (let attempt = 1; attempt <= 3; attempt++) {
                throwIfAborted();
                if (!isCollapsed(item) || hasDetailBody(item)) {
                    return item;
                }
                if (attempt > 1) {
                    console.log(`${LOG}: Retry ${attempt}/3 expanding ${visibleName}`);
                    await sleep(300);
                }
                item.scrollIntoView({ block: 'center', behavior: 'auto' });
                await sleep(100);
                const chevron = getChevron(item);
                if (!chevron) {
                    if (attempt === 3) {
                        throw new Error('Could not find item chevron');
                    }
                    continue;
                }
                chevron.click();
                const ok = await waitUntil(
                    () => !isCollapsed(item) || hasDetailBody(item)
                );
                if (ok) return item;
            }
            throw new Error('Timed out expanding item');
        }

        // ---------- detail parsing ----------

        function extractNameFromDom(item) {
            const nameEl = item.querySelector('[class*="styles_itemName"]');
            if (!nameEl) return null;
            const clone = nameEl.cloneNode(true);
            clone.querySelectorAll(
                '[class*="styles_legacy"], [class*="styles_asterisk"], ' +
                '[class*="styles_icon"], .ddbc-attunement-icon, .Tooltip_container__GbuSP'
            ).forEach(el => el.remove());
            return normalizeText(clone.textContent);
        }

        function extractDdbUrl(item) {
            return cleanUrl(findLink(item, /\/(equipment|magic-items)\//i));
        }

        function getCustomizeValue(detail, label) {
            if (!detail) return null;
            const rows = [...detail.querySelectorAll('[role="listitem"], [class*="styles_item"]')];
            for (const row of rows) {
                const labelEl = row.querySelector('[class*="styles_label"]');
                const valueEl = row.querySelector('[class*="styles_value"]');
                const labelText = normalizeText(labelEl?.textContent);
                if (!labelText) continue;
                if (new RegExp(`^${escapeRegex(label)}:?$`, 'i').test(labelText)) {
                    const value = normalizeText(valueEl?.textContent);
                    return emptyValue(value) ? null : value;
                }
            }
            return null;
        }

        function extractDetailTags(detail) {
            if (!detail) return [];
            const tags = [...detail.querySelectorAll(
                '[class*="styles_tagGroup"] [class*="styles_tag"], ' +
                '[class*="tagGroup"] [class*="tag"]'
            )]
                .map(el => normalizeText(el.textContent))
                .filter(Boolean)
                .filter(t => !/^tags:?$/i.test(t));
            return [...new Set(tags)];
        }

        function extractSpecificType(subtitle, metadata) {
            if (subtitle) {
                const parentheses = subtitle.match(/\(([^)]+)\)/);
                if (parentheses) {
                    let value = normalizeText(parentheses[1]) || '';
                    value = value.replace(/requires attunement.*$/i, '').trim();
                    if (value && !isRarityWord(value)) {
                        return titleCase(value);
                    }
                }
            }
            if (!metadata.length) return null;
            const candidate = metadata[metadata.length - 1];
            if (candidate && !/^(gear|container)$/i.test(candidate)) return candidate;
            return metadata[0] || null;
        }

        function isEquipped(item, detail) {
            if (item.querySelector('.ct-slot-manager__slot--used')) return true;
            const subtitle = normalizeText(
                detail?.querySelector('.ct-item-detail__intro-subtitle')?.textContent
            );
            return /equipped/i.test(subtitle || '');
        }

        function isAttuned(item) {
            return Boolean(item.querySelector('.ddbc-attunement-icon'));
        }

        function isCustomized(item) {
            return Boolean(
                item.querySelector('[class*="styles_asterisk"]') ||
                item.querySelector('[data-tooltip-content*="Customized"]')
            );
        }

        function parseIntro(introText) {
            const text = normalizeText(introText);
            if (!text) {
                return { subtitle: null, rarity: null, metadata: [] };
            }
            const rarity = rarityFromText(text);
            const metadata = text
                .split(',')
                .map(part => normalizeText(part))
                .filter(Boolean);
            return { subtitle: text, rarity, metadata };
        }

        function readQuantity(item) {
            const input = item.querySelector('.ct-simple-quantity__input');
            const value = input?.value?.trim();
            return /^\d+$/.test(value) ? Number(value) : null;
        }

        function extractItem(entry) {
            const { node: item, groupName, isContainer } = entry;
            const detail = item.querySelector('.ct-item-detail');

            const name = isContainer
                ? groupName
                : extractNameFromDom(item);

            const introText = normalizeText(
                detail?.querySelector('.ct-item-detail__intro')?.textContent
            );
            const parsedIntro = parseIntro(introText);

            const nameEl = item.querySelector('[class*="styles_itemName"]');
            const rarity =
                parsedIntro.rarity ||
                rarityFromClassList(nameEl) ||
                rarityFromText(introText);

            const subtitle = parsedIntro.subtitle;
            const metadata = parsedIntro.metadata;

            const category = extractItemCategory(subtitle, metadata, true);
            const type = extractSpecificType(subtitle, metadata);

            const source = getCustomizeValue(detail, 'Source');
            const weight = getCustomizeValue(detail, 'Weight');
            const cost = getCustomizeValue(detail, 'Cost');
            const capacity = getCustomizeValue(detail, 'Capacity');
            const notes = getCustomizeValue(detail, 'Notes');

            let description = normalizeText(
                detail?.querySelector('.ct-item-detail__description')?.textContent
            );
            if (description) {
                description = description.replace(/\n{3,}/g, '\n\n').trim();
            }

            const tags = extractDetailTags(detail);
            const ddbUrl = extractDdbUrl(item);

            const requiresFromSubtitle = extractAttunement(subtitle);
            const requiresFromNotes = /requires attunement/i.test(notes || '');
            const requiresAttunement = requiresFromSubtitle || requiresFromNotes;

            let attunement = extractAttunementText(subtitle);
            if (!attunement && requiresFromNotes) {
                attunement = normalizeText(notes);
            }

            return {
                id: makeId(ddbUrl, name, source),
                name,
                category,
                type,
                rarity,
                requiresAttunement,
                attunement,
                source,
                cost,
                weight,
                capacity: capacity || null,
                properties: null,
                tags,
                description,
                ddbUrl,
                ddbSubtitle: subtitle,
                ddbMetadata: metadata,
                notes: notes || null,
                quantity: readQuantity(item) ?? (isContainer ? 1 : null),
                instanceId: item.getAttribute('data-inventory-id') || null,
                container: isContainer ? null : groupName,
                isContainer,
                equipped: isEquipped(item, detail),
                attuned: isAttuned(item),
                customized: isCustomized(item)
            };
        }

        // ---------- export ----------

        const exportOpts = {
            logPrefix: LOG,
            sourceLabel: cfg.sourceLabel,
            snapshotPrefix: cfg.snapshotPrefix
        };

        async function exportInventory(setLabel) {
            if (!isAvailable()) {
                alert(`Open Manage Inventory so ${cfg.title} is visible.`);
                return;
            }

            const results = [];
            const errors = [];

            const id = characterIdFromUrl();
            let data = null;
            function saveInventory() {
                if (characterIdFromUrl() !== id) throw new Error('Character changed during export');
                const items = inventorySnapshot(results, data, cfg.id === 'my-inventory');
                downloadItemExport(items, errors, { ...exportOpts, identity: identity(data) });
            }

            try {
                if (id) {
                    const response = await fetchCharacterService(`${CHARACTER_API}/v5/character/${id}`)
                        .catch(() => null);
                    throwIfAborted();
                    if (response?.ok && String(response.json?.data?.id) === id) data = response.json.data;
                }
                setLabel(cfg.openingLabel);
                await openCollapsedGroups();

                let entries = getItemEntries();
                if (!entries.length) {
                    alert(`No ${cfg.title} items were found.`);
                    setLabel(cfg.exportLabel);
                    return;
                }

                for (let i = 0; i < entries.length; i++) {
                    throwIfAborted();
                    entries = getItemEntries();
                    const entry = entries[i];
                    if (!entry) {
                        errors.push({
                            name: `Item ${i + 1}`,
                            error: 'Item node disappeared'
                        });
                        continue;
                    }

                    const visibleName = entry.isContainer
                        ? entry.groupName || 'Container'
                        : extractNameFromDom(entry.node) ||
                            entry.groupName ||
                            `Item ${i + 1}`;

                    setLabel(`Exporting ${i + 1}/${entries.length}`);
                    console.log(`${LOG}: ${i + 1}/${entries.length} - ${visibleName}`);

                    try {
                        await expandItemNode(entry.node, visibleName);
                        const fresh = getItemEntries()[i] || entry;
                        const data = extractItem(fresh);
                        results.push(data);
                        console.log('Extracted:', data);
                    } catch (error) {
                        if (isAbortError(error)) throw error;
                        console.error(`${LOG} failed on ${visibleName}:`, error);
                        errors.push({
                            name: visibleName,
                            error: error?.message || String(error)
                        });
                    }

                    await sleep(100);
                }

                saveInventory();
                setLabel(`✓ EXPORTED ${results.length} ITEMS`);
                console.log(
                    `${LOG}: Export complete. ` +
                    `${results.length} items, ${errors.length} errors.`
                );
            } catch (error) {
                if (isAbortError(error)) {
                    if (results.length) saveInventory();
                    setLabel(`Aborted · ${results.length} exported`);
                } else {
                    throw error;
                }
            }
        }

        return {
            id: cfg.id,
            title: cfg.title,
            isAvailable,
            actions: [
                { key: 'export', label: cfg.exportLabel, color: '#246b39', run: exportInventory }
            ]
        };
    }

    const myInventoryModule = makeInventoryModule({
        id: 'my-inventory',
        title: 'My Inventory',
        headingPattern: /^My Inventory$/i,
        logPrefix: 'DDB My Inventory',
        sourceLabel: 'D&D Beyond My Inventory',
        snapshotPrefix: 'ddb-my-inventory',
        openingLabel: 'Opening bags...',
        exportLabel: 'EXPORT MY INVENTORY'
    });

    const partyInventoryModule = makeInventoryModule({
        id: 'party-inventory',
        title: 'Party Inventory',
        headingPattern: /^Party Inventory$/i,
        logPrefix: 'DDB Party Inventory',
        sourceLabel: 'D&D Beyond Party Inventory',
        snapshotPrefix: 'ddb-party-inventory',
        openingLabel: 'Opening party containers...',
        exportLabel: 'EXPORT PARTY INVENTORY'
    });

    // ============================================================
    // MODULE: SPELLS (was Spell Pool Exporter v1.7)
    // ============================================================

    const spellModule = (() => {
        const LOG = 'DDB Spell Exporter';
        const slug = text => slugify(text, 'spell');

        const SCHOOL_NAMES =
            'Abjuration|Conjuration|Divination|Enchantment|Evocation|Illusion|Necromancy|Transmutation';

        const CLASS_NAMES = [
            'Artificer',
            'Bard',
            'Blood Hunter',
            'Cleric',
            'Druid',
            'Paladin',
            'Ranger',
            'Sorcerer',
            'Warlock',
            'Wizard'
        ];

        const FIELD_ALIASES = {
            'Casting Time': ['Casting Time'],
            'Range': ['Range/Area', 'Range / Area', 'Range'],
            'Components': ['Components'],
            'Duration': ['Duration'],
            'Source': ['Source'],
            'Attack/Save': ['Attack/Save', 'Attack / Save', 'Save'],
            'Damage': ['Damage', 'Damage/Effect', 'Damage / Effect'],
            'Classes': ['Classes'],
            'Granted By': ['Granted By', 'Granted by', 'Origin', 'Available For']
        };

        const FIELD_NAMES = [...new Set(Object.values(FIELD_ALIASES).flat())]
            .sort((a, b) => b.length - a.length);

        const STOP_LINES = [
            /^TAGS:?$/i,
            /^Amount to add$/i,
            /^ADD SPELL$/i,
            /^LEARN$/i,
            /^PREPARE$/i,
            /^PREPARED$/i,
            /^UNPREPARE$/i,
            /^DELETE$/i,
            /^ALWAYS PREPARED$/i
        ];

        const SHOP_SELECTORS = [
            '.ct-spell-manage-pane',
            '.ct-spell-manager',
            '.ct-class-spell-manager'
        ];

        const ITEM_SELECTORS = [
            '.ct-spell-manager__spell'
        ];

        const HEADING_PATTERNS = [/^add spells$/i, /^manage spells$/i];

        let shopCache = null;
        let shopCacheAt = 0;
        let characterContext = null;

        // ---------- shop helpers ----------

        function scopedRoots() {
            return [
                ...document.querySelectorAll('[role="dialog"]'),
                ...document.querySelectorAll('.ct-sidebar'),
                ...document.querySelectorAll('[class*="styles_sidebar"]'),
                ...document.querySelectorAll('[class*="Sidebar"]')
            ].filter(node => node && node.querySelector);
        }

        function headingText(el) {
            const text = normalizeText(el.textContent);
            if (!text || text.length > 40) return null;
            return text;
        }

        function isActionLabel(text) {
            return /^(learn|prepare|prepared|unprepare|delete|remove|add spell|always prepared)$/i.test(
                text || ''
            );
        }

        function isPagerButton(button) {
            const text = (button.textContent || '').trim().toLowerCase();
            return text === 'load more' || text === 'show more' || text === 'see more';
        }

        function findLoadMoreIn(root) {
            if (!root) return null;
            return [...root.querySelectorAll('button')].find(isPagerButton) || null;
        }

        function classText(el) {
            if (!el || el.className == null) return '';
            return String(el.className);
        }

        function isShopLike(el) {
            const cls = classText(el);
            if (/spell-manage|spell-shop|SpellShop|SpellManager|equipment-shop/i.test(cls)) {
                return true;
            }
            return el.getAttribute?.('role') === 'dialog';
        }

        function looksLikeSpellRow(el) {
            if (!el) return false;
            if (el.querySelector('a[href*="/spells/"]')) return true;
            if ([...el.querySelectorAll('button')].some(button =>
                /^(learn|prepare)$/i.test((button.textContent || '').trim())
            )) {
                return true;
            }
            const text = el.innerText || '';
            if (/casting time/i.test(text)) return true;
            return text
                .split('\n')
                .map(line => line.trim())
                .filter(Boolean)
                .slice(0, 8)
                .some(looksLikeSubtitle);
        }

        function nodeMatchesAny(el, selectors) {
            return selectors.some(selector => {
                try {
                    return el.matches(selector);
                } catch {
                    return false;
                }
            });
        }

        function rowFromInside(el, root) {
            let node = el;
            while (node && node !== root) {
                if (node.classList?.contains('ddbc-collapsible')) return node;
                if (nodeMatchesAny(node, ITEM_SELECTORS)) return node;
                node = node.parentElement;
            }
            node = el;
            while (node && node.parentElement && node !== root) {
                const parent = node.parentElement;
                if (parent === root || parent === document.body) break;
                const similar = [...parent.children].filter(child =>
                    child.tagName === node.tagName &&
                    classText(child) === classText(node)
                );
                if (similar.length >= 2) return node;
                node = parent;
            }
            return el.closest('li, article, [role="listitem"]');
        }

        function dedupeOuterNodes(nodes) {
            const unique = [];
            for (const node of nodes) {
                if (!node || unique.includes(node)) continue;
                unique.push(node);
            }
            return unique.filter(el =>
                !unique.some(other => other !== el && other.contains(el))
            );
        }

        function isAddSpellsList(el) {
            return [...el.querySelectorAll('button')].some(button =>
                /^(learn|prepare)$/i.test((button.textContent || '').trim())
            );
        }

        function isSpellShopContext(root) {
            if (!root) return false;
            if (isAddSpellsList(root)) return true;
            if (root.querySelector('a[href*="/spells/"]')) return true;
            const sample = (root.innerText || '').slice(0, 2000);
            return /add spells|manage spells|cantrip|\d+(?:st|nd|rd|th)[-\s]?level/i.test(
                sample
            );
        }

        function getItemNodes(root) {
            if (!root) return [];
            const spells = [...root.querySelectorAll('.ct-spell-manager__spell')];
            if (spells.length) return spells;

            const collapsibles = [...root.querySelectorAll('.ddbc-collapsible')].filter(el => {
                if (el.classList.contains('ct-spell-slot-manager__group')) return false;
                if (el.classList.contains('ct-class-spell-manager__group')) return false;
                if (
                    el.parentElement &&
                    el.parentElement.closest('.ct-spell-manager__spell')
                ) {
                    return false;
                }
                return looksLikeSpellRow(el);
            });
            if (collapsibles.length) return collapsibles;

            const fromLinks = [...root.querySelectorAll('a[href*="/spells/"]')]
                .map(anchor => rowFromInside(anchor, root))
                .filter(Boolean);
            const fromButtons = [...root.querySelectorAll('button')]
                .filter(button =>
                    /^(learn|prepare)$/i.test((button.textContent || '').trim())
                )
                .map(button => rowFromInside(button, root))
                .filter(Boolean);

            return dedupeOuterNodes([...fromLinks, ...fromButtons]);
        }

        function findShopByHeading(root) {
            const candidates = [
                ...root.querySelectorAll('h1, h2, h3, h4, h5, [role="heading"]'),
                ...root.querySelectorAll(
                    '[class*="heading"], [class*="Heading"], [class*="Title"]'
                )
            ];
            for (const heading of candidates) {
                if (heading.closest('button')) continue;
                const text = headingText(heading);
                if (!text) continue;
                if (!HEADING_PATTERNS.some(pattern => pattern.test(text))) continue;

                let node = heading.parentElement;
                for (let depth = 0; depth < 10 && node && node !== document.body; depth++) {
                    if (getItemNodes(node).length) return node;
                    node = node.parentElement;
                }
            }
            return null;
        }

        function collectShopCandidates() {
            const candidates = [];
            const push = el => {
                if (el && !candidates.includes(el)) candidates.push(el);
            };

            for (const selector of SHOP_SELECTORS) {
                document.querySelectorAll(selector).forEach(push);
            }
            for (const root of scopedRoots()) {
                if (
                    isShopLike(root) ||
                    findLoadMoreIn(root) ||
                    isAddSpellsList(root)
                ) {
                    push(root);
                }
            }
            const headingShop = findShopByHeading(document.body);
            if (headingShop) push(headingShop);
            return candidates;
        }

        function shopScore(el) {
            if (!el) return 0;
            const items = getItemNodes(el);
            if (!items.length) return 0;
            let score = items.length;
            if (findLoadMoreIn(el)) score += 5;
            if (isShopLike(el)) score += 1000;
            if (isSpellShopContext(el)) score += 500;
            return score;
        }

        function findShop() {
            let best = null;
            let bestScore = 0;
            for (const el of collectShopCandidates()) {
                const score = shopScore(el);
                if (score > bestScore) {
                    best = el;
                    bestScore = score;
                }
            }
            return bestScore > 0 ? best : null;
        }

        function getShop() {
            if (
                shopCache &&
                Date.now() - shopCacheAt < 400 &&
                document.contains(shopCache)
            ) {
                return shopCache;
            }
            shopCache = findShop();
            shopCacheAt = Date.now();
            return shopCache;
        }

        function getItems() {
            const shop = getShop();
            if (!shop) return [];
            return getItemNodes(shop);
        }

        function getItemCount() {
            return getItems().length;
        }

        function getItemAt(index) {
            return getItems()[index] || null;
        }

        function isCollapsed(item) {
            if (item.classList.contains('ddbc-collapsible--collapsed')) return true;
            if (item.classList.contains('ddbc-collapsible--opened')) return false;
            const header = getHeader(item);
            const expanded = header?.getAttribute('aria-expanded');
            if (expanded === 'false') return true;
            if (expanded === 'true') return false;
            return !hasDetailBody(item);
        }

        function getHeader(item) {
            const chevron = item.querySelector('.ddbc-collapsible__header-status');
            if (chevron) return chevron;
            const primary = item.querySelector(
                '.ddbc-collapsible__header-content-primary'
            );
            if (primary) return primary;
            const header =
                item.querySelector('.ddbc-collapsible__header') ||
                item.querySelector('[class*="collapsible__header"]') ||
                item.querySelector('[aria-expanded]');
            if (!header) return null;
            if (header.closest('a[href]')) return null;
            if (header.querySelector('.ct-spell-manager__spell-header-actions')) {
                return header.querySelector('.ddbc-collapsible__header-status') ||
                    header.querySelector('.ddbc-collapsible__header-content-primary') ||
                    header;
            }
            if (isActionLabel(normalizeText(header.textContent))) return null;
            return header;
        }

        // ---------- load more ----------

        function getLoadMoreButton() {
            const shop = getShop();
            if (!shop) return null;
            const scopes = [shop];
            const dialog = shop.closest('[role="dialog"]') ||
                shop.closest('.ct-sidebar');
            if (dialog && dialog !== shop) scopes.push(dialog);
            else if (
                shop.parentElement &&
                shop.parentElement !== document.body
            ) {
                scopes.push(shop.parentElement);
            }
            for (const scope of scopes) {
                const button = findLoadMoreIn(scope);
                if (button) return button;
            }
            return null;
        }

        function loadMoreState() {
            const button = getLoadMoreButton();
            if (!button) return { status: 'missing', button: null };
            if (button.disabled) return { status: 'disabled', button };
            return { status: 'enabled', button };
        }

        async function waitForExpanded(item, timeout = 4000) {
            const start = Date.now();
            while (Date.now() - start < timeout) {
                throwIfAborted();
                if (!isCollapsed(item) || hasDetailBody(item)) {
                    await sleep(150);
                    return true;
                }
                await sleep(50);
            }
            return false;
        }

        // ---------- text parsing ----------

        function getRawLines(item) {
            return item.innerText
                .replace(/\r/g, '')
                .split('\n')
                .map(line => line.trim());
        }

        function getLines(item) {
            return getRawLines(item).filter(Boolean);
        }

        function isStopLine(line) {
            return STOP_LINES.some(pattern => pattern.test(line));
        }

        function fieldLabelRegex(fieldName) {
            return new RegExp(
                `^${escapeRegex(fieldName)}(?:\\s*:\\s*|\\s*$)(.*)$`,
                'i'
            );
        }

        function isKnownField(line) {
            const text = String(line || '').trim();
            if (!text) return false;
            return FIELD_NAMES.some(field => fieldLabelRegex(field).test(text));
        }

        function stripEmbeddedFields(value) {
            if (!value) return value;
            let trimmed = value;
            for (const field of FIELD_NAMES) {
                trimmed = trimmed.replace(
                    new RegExp(`\\s+${escapeRegex(field)}\\s*:\\s*.*$`, 'i'),
                    ''
                );
            }
            return trimmed.trim();
        }

        function extractField(lines, fieldName) {
            const regex = fieldLabelRegex(fieldName);
            const index = lines.findIndex(line => regex.test(String(line || '').trim()));
            if (index === -1) {
                return extractInlineField(lines, fieldName);
            }

            const match = String(lines[index] || '').trim().match(regex);
            const first = stripEmbeddedFields(match?.[1]?.trim() || '');
            if (!emptyValue(first)) {
                return normalizeText(first);
            }

            let i = index + 1;
            while (i < lines.length && !lines[i]) i++;
            if (i >= lines.length) return null;
            if (isKnownField(lines[i]) || isStopLine(lines[i])) return null;

            const value = normalizeText(stripEmbeddedFields(lines[i]));
            return emptyValue(value) ? null : value;
        }

        function extractInlineField(lines, fieldName) {
            const regex = new RegExp(
                `(?:^|\\s)${escapeRegex(fieldName)}\\s*:\\s*(.+)$`,
                'i'
            );
            const leading = new RegExp(`^${escapeRegex(fieldName)}(?:\\s*:|\\s*$)`, 'i');
            for (const line of lines) {
                if (leading.test(String(line || '').trim())) continue;
                const match = line.match(regex);
                if (!match) continue;
                const value = normalizeText(stripEmbeddedFields(match[1]));
                if (!emptyValue(value)) return value;
            }
            return null;
        }

        function extractKeyedField(lines, key) {
            const aliases = FIELD_ALIASES[key] || [key];
            for (const alias of aliases) {
                const value = extractField(lines, alias);
                if (!emptyValue(value)) return value;
            }
            return null;
        }

        function lastKnownFieldIndex(lines) {
            let last = -1;
            for (let i = 0; i < lines.length; i++) {
                if (isKnownField(lines[i])) last = i;
            }
            return last;
        }

        // ---------- name / url / id ----------

        function extractName(item) {
            const nameEl =
                item.querySelector('[class*="styles_spellName"]') ||
                item.querySelector('[class*="styles_itemName"]') ||
                item.querySelector('[class*="spellName"]') ||
                item.querySelector('a[href*="/spells/"]');
            if (nameEl) {
                for (const node of nameEl.childNodes) {
                    if (node.nodeType === Node.TEXT_NODE) {
                        const text = normalizeText(node.textContent);
                        if (text && !isActionLabel(text)) return text;
                    }
                }
                const clone = nameEl.cloneNode(true);
                clone.querySelectorAll(
                    '[class*="styles_level"], [class*="Icon"], svg, [data-tooltip-content]'
                ).forEach(el => el.remove());
                const cleaned = normalizeText(clone.textContent);
                if (cleaned && !isActionLabel(cleaned)) return cleaned;
            }
            const header = getHeader(item);
            if (header) {
                const first = normalizeText(header.innerText?.split('\n')[0]);
                if (first && !isActionLabel(first) && !looksLikeSubtitle(first)) {
                    return first;
                }
            }
            return null;
        }

        function extractDdbUrl(item) {
            return cleanUrl(findLink(item, /\/spells\//i));
        }

        function extractId(ddbUrl, name, source) {
            return makeId(ddbUrl, name, source, 'spell');
        }

        function extractHeaderMetadata(item) {
            return [...item.querySelectorAll('.ddbc-collapsible__header-meta-item')]
                .map(el => normalizeText(el.textContent))
                .filter(Boolean);
        }

        function looksLikeSubtitle(line) {
            const text = normalizeText(line);
            if (!text || text.length > 120) return false;
            if (/\bcantrip\b/i.test(text)) return true;
            if (/^\(\s*\d+(?:st|nd|rd|th)\s*\)$/i.test(text)) return true;
            if (/\d+(?:st|nd|rd|th)[-\s]?level\b/i.test(text)) return true;
            if (/\blevel\s+\d+\b/i.test(text)) return true;
            return new RegExp(`\\b(?:${SCHOOL_NAMES})\\b`, 'i').test(text) &&
                text.length < 80;
        }

        function subtitleFromDom(item) {
            const selectors = [
                '[class*="itemSnippet"]',
                '[class*="ItemSnippet"]',
                '[class*="itemType"]',
                '[class*="styles_type"]',
                '[class*="styles_subtitle"]',
                '[class*="styles_level"]',
                '[class*="spellLevel"]',
                '[class*="SpellLevel"]'
            ];
            for (const selector of selectors) {
                const el = item.querySelector(selector);
                const text = normalizeText(el?.textContent);
                if (looksLikeSubtitle(text)) return text;
            }
            const header = getHeader(item);
            if (header) {
                for (const el of header.querySelectorAll('*')) {
                    const text = normalizeText(el.textContent);
                    if (looksLikeSubtitle(text)) return text;
                }
            }
            return null;
        }

        function headerDetailLines(lines) {
            const header = [];
            for (const line of lines) {
                if (isKnownField(line) || isStopLine(line)) {
                    break;
                }
                header.push(line);
                if (header.length >= 12) break;
            }
            return header;
        }

        function extractSubtitle(item, lines, metadata) {
            const fromDom = subtitleFromDom(item);
            if (fromDom) return fromDom;
            const fromHeader = headerDetailLines(lines).find(looksLikeSubtitle);
            if (fromHeader) return fromHeader;
            const fromMeta = (metadata || []).find(looksLikeSubtitle);
            return fromMeta || null;
        }

        function parseLevelToken(text) {
            if (!text) return null;
            if (/\bcantrip\b/i.test(text)) return 0;
            const short = String(text).match(/\(?\s*(\d+)(?:st|nd|rd|th)\s*\)?/i);
            if (short) return Number(short[1]);
            const ordinal = String(text).match(/(\d+)(?:st|nd|rd|th)[-\s]?level/i);
            if (ordinal) return Number(ordinal[1]);
            const levelN = String(text).match(/\blevel\s+(\d+)\b/i);
            if (levelN) return Number(levelN[1]);
            return null;
        }

        function extractLevel(item, subtitle, metadata) {
            const fromDom = parseLevelToken(
                item.querySelector('[class*="styles_level"]')?.textContent
            );
            if (fromDom != null) return fromDom;
            return parseLevelToken(
                [subtitle, ...(metadata || [])].filter(Boolean).join(' ')
            );
        }

        function extractSchool(subtitle, metadata) {
            const text = [subtitle, ...(metadata || [])].filter(Boolean).join(' ');
            const match = text.match(new RegExp(`\\b(${SCHOOL_NAMES})\\b`, 'i'));
            if (!match) return null;
            return titleCase(match[1].toLowerCase());
        }

        function extractRitual(item, subtitle, duration, tags) {
            if (item.querySelector('[data-tooltip-content="Ritual"]')) return true;
            const blob = [subtitle, duration, ...(tags || [])].join(' ');
            return /\britual\b/i.test(blob);
        }

        function extractConcentration(item, duration, subtitle) {
            if (item.querySelector('[data-tooltip-content="Concentration"]')) {
                return true;
            }
            const blob = [duration, subtitle].join(' ');
            return /\bconcentration\b/i.test(blob);
        }

        function skipFieldValue(lines, start) {
            let i = start;
            while (i < lines.length && !lines[i]) i++;
            if (
                i < lines.length &&
                lines[i] &&
                !isKnownField(lines[i]) &&
                !isStopLine(lines[i])
            ) {
                i++;
            }
            return i;
        }

        function looksLikeSourceLine(line, nextLine) {
            if (!line) return false;
            if (/pg\.?\s*\d+/i.test(line)) return true;
            if (line.length > 90 || /[.!?]\s/.test(line)) return false;
            if (/guide|handbook|realms|manual|compendium|supplement/i.test(line)) {
                return true;
            }
            return Boolean(
                nextLine &&
                line.length <= 80 &&
                /^(you|this|while|when|the |a |an )/i.test(nextLine)
            );
        }

        function peelSourceFromDescription(source, description) {
            if (source || !description) {
                return { source, description };
            }
            const parts = description.split('\n');
            while (parts.length && !parts[0].trim()) parts.shift();
            if (!parts.length) return { source, description };
            const first = parts[0].trim();
            const rest = parts.slice(1);
            while (rest.length && !rest[0].trim()) rest.shift();
            const nextLine = rest[0] ? rest[0].trim() : '';
            if (!looksLikeSourceLine(first, nextLine)) {
                return { source, description };
            }
            return {
                source: first,
                description: rest.join('\n').trim() || null
            };
        }

        function extractDescription(item) {
            const lines = getRawLines(item);
            const sourceIndex = lines.findIndex(line =>
                fieldLabelRegex('Source').test(String(line || '').trim())
            );
            let start;

            if (sourceIndex !== -1) {
                const inline = stripEmbeddedFields(
                    (String(lines[sourceIndex] || '').trim().match(
                        fieldLabelRegex('Source')
                    ) || [])[1]?.trim() || ''
                );
                start = emptyValue(inline)
                    ? skipFieldValue(lines, sourceIndex + 1)
                    : sourceIndex + 1;
            } else {
                const lastField = lastKnownFieldIndex(lines);
                if (lastField === -1) {
                    start = 0;
                } else {
                    const inline = stripEmbeddedFields(
                        (lines[lastField].match(/^[^:]+:\s*(.*)$/) || [])[1]
                            ?.trim() || ''
                    );
                    start = emptyValue(inline)
                        ? skipFieldValue(lines, lastField + 1)
                        : lastField + 1;
                }
            }

            while (start < lines.length && !lines[start]) start++;

            let end = lines.length;
            for (let i = start; i < lines.length; i++) {
                if (isStopLine(lines[i])) {
                    end = i;
                    break;
                }
            }

            const descriptionLines = lines.slice(start, end);
            while (descriptionLines.length && !descriptionLines[0]) {
                descriptionLines.shift();
            }
            while (
                descriptionLines.length &&
                !descriptionLines[descriptionLines.length - 1]
            ) {
                descriptionLines.pop();
            }
            if (!descriptionLines.length) return null;

            const cleaned = [];
            for (const line of descriptionLines) {
                if (!line) {
                    if (cleaned.length && cleaned[cleaned.length - 1] !== '') {
                        cleaned.push('');
                    }
                    continue;
                }
                if (isKnownField(line)) continue;
                cleaned.push(line);
            }

            return cleaned.join('\n').trim() || null;
        }

        function splitDescriptionAndHigher(description) {
            if (!description) {
                return { description: null, higherLevels: null };
            }
            const lines = description.split('\n');
            const idx = lines.findIndex(line =>
                /^(at higher levels|cantrip upgrade)\b/i.test(line.trim())
            );
            if (idx === -1) {
                return { description, higherLevels: null };
            }

            const heading = lines[idx].trim();
            const rest = lines.slice(idx + 1).join('\n').trim();
            const inline = heading.match(
                /^(?:at higher levels|cantrip upgrade)\s*:?\s*(.+)$/i
            );
            let higher = rest;
            if (
                inline?.[1] &&
                !/^(at higher levels|cantrip upgrade)$/i.test(inline[1])
            ) {
                higher = [inline[1], rest].filter(Boolean).join('\n').trim();
            }

            return {
                description: lines.slice(0, idx).join('\n').trim() || null,
                higherLevels: higher || null
            };
        }

        function extractTags(item) {
            const lines = getLines(item);
            const tagsIndex = lines.findIndex(line => /^TAGS:?$/i.test(line));
            if (tagsIndex === -1) return [];

            const tags = [];
            for (let i = tagsIndex + 1; i < lines.length; i++) {
                const line = lines[i];
                if (isStopLine(line)) break;
                if (line && !/^[+-]?\d+$/.test(line) && !isActionLabel(line)) {
                    tags.push(line);
                }
            }
            return [...new Set(tags)];
        }

        function extractClasses(item, tags, rawLines) {
            const heading = item.closest('.ct-class-spell-manager')
                ?.querySelector('.ct-class-spell-manager__heading');
            const fromHeading = normalizeText(heading?.textContent);
            const fromField = extractKeyedField(rawLines, 'Classes');
            const fromSplit = fromField
                ? fromField.split(/[,/]/).map(part => part.trim()).filter(Boolean)
                : [];
            const fromTags = (tags || []).filter(tag =>
                CLASS_NAMES.some(name =>
                    new RegExp(`\\b${escapeRegex(name)}\\b`, 'i').test(tag)
                )
            );
            const all = [
                ...(fromHeading ? [fromHeading] : []),
                ...fromSplit,
                ...fromTags
            ];
            return [...new Set(all)];
        }

        function hasDetailBody(item) {
            const lines = getLines(item);
            return lines.some(line =>
                isKnownField(line) || /^TAGS:?$/i.test(line)
            );
        }

        // ---------- prep state / access source ----------

        function buttonLabel(button) {
            return normalizeText(button.textContent);
        }

        function extractManagerContext(item) {
            const manager = item.closest('.ct-class-spell-manager');
            const heading = normalizeText(
                manager?.querySelector('.ct-class-spell-manager__heading')?.textContent
            );
            return { manager, heading };
        }

        function extractPrepState(item, level) {
            const actions = item.querySelector(
                '.ct-spell-manager__spell-header-actions'
            );
            const alwaysPrepared = Boolean(
                item.querySelector('.ct-spell-manager__spell-always') ||
                /always prepared/i.test(actions?.textContent || '')
            );
            const labels = [...item.querySelectorAll(
                '.ct-spell-manager__spell-header-actions button'
            )].map(buttonLabel).filter(Boolean);
            const has = name => labels.some(label =>
                new RegExp(`^${escapeRegex(name)}$`, 'i').test(label)
            );
            const action =
                alwaysPrepared ? 'Always Prepared' :
                has('Unprepare') ? 'Unprepare' :
                has('Prepare') ? 'Prepare' :
                has('Delete') ? 'Delete' :
                has('Remove') ? 'Remove' :
                has('Learn') ? 'Learn' :
                (labels[0] || null);
            const known =
                alwaysPrepared ||
                has('Unprepare') ||
                has('Prepare') ||
                has('Delete') ||
                has('Remove');
            const isCantrip = level === 0;
            const currentlyPrepared = alwaysPrepared || has('Unprepare');
            const countsAgainstPrep = has('Unprepare') && !alwaysPrepared && !isCantrip;

            return {
                currentlyPrepared,
                alwaysPrepared,
                countsAgainstPrep,
                known,
                action
            };
        }

        function extractGrantedByText(item, rawLines) {
            return extractKeyedField(rawLines, 'Granted By');
        }

        function isClassName(text) {
            if (!text) return false;
            return CLASS_NAMES.some(name => name.toLowerCase() === text.toLowerCase());
        }

        function stripSourceTag(name) {
            return normalizeText(String(name || '').replace(/\s*\([^)]*\)\s*$/, '')) ||
                normalizeText(name);
        }

        async function fetchCharacterData() {
            const id = characterIdFromUrl();
            if (!id) {
                return { data: null, endpoint: null, error: 'No character id in URL' };
            }
            const urls = [
                `${CHARACTER_API}/v5/character/${id}`,
                `${CHARACTER_API}/v4/character/${id}`
            ];
            const errors = [];
            for (const url of urls) {
                const result = await fetchCharacterService(url);
                if (!result.ok) {
                    errors.push(`${url} → ${result.error}`);
                    continue;
                }
                const data = result.json?.data || result.json;
                if (data && (data.classes || data.classSpells || data.spells)) {
                    return { data, endpoint: url, error: null };
                }
                errors.push(`${url} → unexpected payload`);
            }
            return { data: null, endpoint: null, error: errors.join('; ') };
        }

        function findByComponentId(list, componentId) {
            if (componentId == null) return null;
            return (list || []).find(entry =>
                entry?.id === componentId ||
                entry?.definition?.id === componentId ||
                entry?.entityId === componentId
            ) || null;
        }

        function classFeatureById(classes, componentId) {
            for (const cls of classes || []) {
                const subclassFeatures = cls.subclassDefinition?.classFeatures || [];
                const subclassHit = subclassFeatures.find(feature =>
                    feature.id === componentId
                );
                if (subclassHit) {
                    return {
                        feature: subclassHit,
                        className: cls.definition?.name,
                        subclassName: stripSourceTag(cls.subclassDefinition?.name),
                        isSubclass: true
                    };
                }
                const classHit = (cls.classFeatures || []).find(feature =>
                    feature.definition?.id === componentId
                );
                if (classHit) {
                    return {
                        feature: classHit.definition,
                        className: cls.definition?.name,
                        subclassName: stripSourceTag(cls.subclassDefinition?.name),
                        isSubclass: Boolean(classHit.definition?.isSubClassFeature)
                    };
                }
            }
            return null;
        }

        function originFromClassComponent(classes, spell) {
            const feature = classFeatureById(classes, spell.componentId);
            if (feature?.isSubclass && feature.subclassName) {
                return {
                    sourceKind: 'subclass',
                    sourceLabel: feature.subclassName,
                    grantedByFeature: feature.feature?.name || null
                };
            }
            if (feature?.className) {
                return {
                    sourceKind: 'class',
                    sourceLabel: feature.className,
                    grantedByFeature: feature.feature?.name || null
                };
            }
            return {
                sourceKind: 'class',
                sourceLabel: classes?.[0]?.definition?.name || null,
                grantedByFeature: null
            };
        }

        function recordFromJsonSpell(spell, bucket, extras) {
            const name = spell?.definition?.name;
            if (!name) return null;
            return {
                name,
                bucket,
                prepared: spell.prepared === true,
                alwaysPrepared: spell.alwaysPrepared === true,
                preparedExplicit: typeof spell.prepared === 'boolean',
                alwaysPreparedExplicit: typeof spell.alwaysPrepared === 'boolean',
                countsAsKnownSpell: spell.countsAsKnownSpell,
                componentId: spell.componentId,
                componentTypeId: spell.componentTypeId,
                definition: spell.definition || null,
                ...extras
            };
        }

        function buildCharacterContext(data, endpoint, fetchError) {
            const classes = data?.classes || [];
            const byName = new Map();
            const itemNames = new Set();
            const featNames = new Set();
            const speciesNames = new Set();
            const subclassNames = new Set();
            const featureNames = new Set();
            const grantedRecords = [];
            const limitations = [];

            function add(record, asGrant) {
                if (!record?.name) return;
                const key = record.name.toLowerCase();
                const list = byName.get(key) || [];
                list.push(record);
                byName.set(key, list);
                if (asGrant) grantedRecords.push(record);
            }

            for (const cls of classes) {
                const subclassName = stripSourceTag(cls.subclassDefinition?.name);
                if (subclassName) subclassNames.add(subclassName.toLowerCase());
                for (const feature of cls.classFeatures || []) {
                    const name = normalizeText(
                        feature.definition?.name || feature.name
                    );
                    if (name) featureNames.add(name.toLowerCase());
                }
                for (const feature of cls.subclassDefinition?.classFeatures || []) {
                    const name = normalizeText(
                        feature.name || feature.definition?.name
                    );
                    if (name) featureNames.add(name.toLowerCase());
                }
            }

            for (const item of data?.inventory || []) {
                const name = normalizeText(item.definition?.name);
                if (name) itemNames.add(name.toLowerCase());
            }
            for (const feat of data?.feats || []) {
                const name = normalizeText(feat.definition?.name);
                if (name) featNames.add(name.toLowerCase());
            }
            const raceName = stripSourceTag(
                data?.race?.fullName || data?.race?.baseName
            );
            if (raceName) speciesNames.add(raceName.toLowerCase());

            for (const group of data?.classSpells || []) {
                const cls = classes.find(entry => entry.id === group.characterClassId);
                const className = cls?.definition?.name || null;
                for (const spell of group.spells || []) {
                    add(recordFromJsonSpell(spell, 'classSpells', {
                        sourceKind: 'class',
                        sourceLabel: className,
                        grantedByFeature: null
                    }), false);
                }
            }

            const buckets = [
                ['race', 'species'],
                ['class', 'class'],
                ['feat', 'feat'],
                ['item', 'item'],
                ['background', 'background']
            ];
            for (const [bucket, defaultKind] of buckets) {
                for (const spell of data?.spells?.[bucket] || []) {
                    let sourceKind = defaultKind;
                    let sourceLabel = null;
                    let grantedByFeature = null;

                    if (bucket === 'race') {
                        sourceLabel = raceName;
                    } else if (bucket === 'feat') {
                        const feat = findByComponentId(data.feats, spell.componentId);
                        sourceLabel = feat?.definition?.name || null;
                    } else if (bucket === 'item') {
                        const item = (data.inventory || []).find(entry =>
                            entry.definition?.id === spell.componentId
                        );
                        sourceLabel = item?.definition?.name || null;
                    } else if (bucket === 'background') {
                        sourceLabel = data.background?.definition?.name || null;
                    } else if (bucket === 'class') {
                        const origin = originFromClassComponent(classes, spell);
                        sourceKind = origin.sourceKind;
                        sourceLabel = origin.sourceLabel;
                        grantedByFeature = origin.grantedByFeature;
                    }

                    add(recordFromJsonSpell(spell, bucket, {
                        sourceKind,
                        sourceLabel,
                        grantedByFeature
                    }), true);
                }
            }

            const jsonNames = [...byName.keys()];
            if (data && jsonNames.length < 20) {
                limitations.push(
                    'Authenticated character JSON listed far fewer spells than Manage Spells. ' +
                    'Subclass always-prepared grants are often omitted from this payload, ' +
                    'so sourceKind/sourceLabel may stay unresolved for Always Prepared rows.'
                );
            }
            if (fetchError) {
                limitations.push(
                    `Character JSON was not loaded (${fetchError}). ` +
                    'Prep buttons are still scraped from the DOM; grant origin is not.'
                );
            }

            return {
                loaded: Boolean(data),
                error: fetchError,
                endpoint,
                characterName: data?.name || null,
                byName,
                grantedRecords,
                classes,
                itemNames,
                featNames,
                speciesNames,
                subclassNames,
                featureNames,
                jsonSpellCount: jsonNames.length,
                limitations
            };
        }

        function headingKind(heading, context) {
            if (!heading || !context) return null;
            const key = heading.toLowerCase();
            if (isClassName(heading)) return 'class';
            if (context.subclassNames.has(key)) return 'subclass';
            if (context.itemNames.has(key)) return 'item';
            if (context.featNames.has(key)) return 'feat';
            if (context.speciesNames.has(key)) return 'species';
            return null;
        }

        function pickJsonOrigin(name, prep, managerHeading, context) {
            const hits = context?.byName?.get(String(name || '').toLowerCase()) || [];
            if (!hits.length) return null;
            const kind = headingKind(managerHeading, context);

            if (kind && kind !== 'class') {
                const match = hits.find(hit => hit.sourceKind === kind);
                if (match) return match;
            }
            if (prep.alwaysPrepared) {
                const granted = hits.find(hit =>
                    hit.bucket !== 'classSpells' || hit.alwaysPrepared
                );
                if (granted) return granted;
            }
            if (kind === 'class' || isClassName(managerHeading)) {
                const list = hits.find(hit => hit.bucket === 'classSpells');
                if (list) return list;
            }
            return hits[0];
        }

        function jsonMatchOf(hit) {
            return hit ? {
                bucket: hit.bucket,
                prepared: hit.prepared,
                alwaysPrepared: hit.alwaysPrepared
            } : null;
        }

        function resolveAccessSource(item, name, prep, rawLines, context) {
            const { heading } = extractManagerContext(item);
            const grantedBy = extractGrantedByText(item, rawLines);
            const jsonHit = pickJsonOrigin(name, prep, heading, context);
            const kindFromHeading = headingKind(heading, context);

            if (jsonHit?.sourceKind && jsonHit?.sourceLabel) {
                return {
                    sourceKind: jsonHit.sourceKind,
                    sourceLabel: jsonHit.sourceLabel,
                    countsAgainstPrep: prep.countsAgainstPrep,
                    sourceDetection: 'character-json',
                    grantedByFeature: jsonHit.grantedByFeature || grantedBy,
                    accessManager: heading,
                    jsonMatch: jsonMatchOf(jsonHit)
                };
            }

            if (grantedBy) {
                const kind = headingKind(grantedBy, context) || kindFromHeading;
                return {
                    sourceKind: kind,
                    sourceLabel: grantedBy,
                    countsAgainstPrep: prep.countsAgainstPrep,
                    sourceDetection: 'dom-granted-by',
                    grantedByFeature: grantedBy,
                    accessManager: heading,
                    jsonMatch: jsonMatchOf(jsonHit)
                };
            }

            if (kindFromHeading === 'item' || kindFromHeading === 'feat' ||
                kindFromHeading === 'species' || kindFromHeading === 'subclass') {
                return {
                    sourceKind: kindFromHeading,
                    sourceLabel: heading,
                    countsAgainstPrep: prep.countsAgainstPrep,
                    sourceDetection: 'dom-heading',
                    grantedByFeature: null,
                    accessManager: heading,
                    jsonMatch: null
                };
            }

            if (isClassName(heading) && !prep.alwaysPrepared) {
                return {
                    sourceKind: 'class',
                    sourceLabel: heading,
                    countsAgainstPrep: prep.countsAgainstPrep,
                    sourceDetection: 'dom-heading',
                    grantedByFeature: null,
                    accessManager: heading,
                    jsonMatch: jsonMatchOf(jsonHit)
                };
            }

            return {
                sourceKind: null,
                sourceLabel: null,
                countsAgainstPrep: prep.countsAgainstPrep,
                sourceDetection: 'unresolved',
                grantedByFeature: jsonHit?.grantedByFeature || null,
                accessManager: heading,
                jsonMatch: jsonMatchOf(jsonHit)
            };
        }

        function stripTrailingNameStar(name) {
            return String(name || '').replace(/\*+\s*$/g, '').trim();
        }

        function splitDisplayName(name) {
            const raw = normalizeText(name);
            const cleaned = normalizeText(stripTrailingNameStar(raw || '')) || raw;
            return {
                name: cleaned || null,
                rawName: raw && cleaned && raw !== cleaned ? raw : null
            };
        }

        function normalizeSpellName(name) {
            return stripTrailingNameStar(name)
                .toLowerCase()
                .replace(/['’]/g, '')
                .replace(/\s+/g, ' ')
                .trim();
        }

        function findSameNameSpells(exported, name) {
            const key = normalizeSpellName(name);
            return (exported || []).filter(spell =>
                normalizeSpellName(spell.name) === key
            );
        }

        function normalizeAccessPart(value) {
            return String(value || '').toLowerCase().trim();
        }

        function getAccessIdentity(access) {
            const label = normalizeAccessPart(access?.sourceLabel);
            const manager = normalizeAccessPart(access?.accessManager) || label;
            return [
                normalizeAccessPart(access?.sourceKind),
                label,
                manager,
                normalizeAccessPart(access?.grantedByFeature)
            ].join('|');
        }

        function hasAccessIdentity(access) {
            return Boolean(
                normalizeAccessPart(access?.sourceLabel) ||
                normalizeAccessPart(access?.grantedByFeature)
            );
        }

        function isUnresolvedPlaceholder(access) {
            return access?.sourceDetection === 'unresolved' && !hasAccessIdentity(access);
        }

        function accessIdentityKeys(access) {
            return [
                access?.sourceLabel,
                access?.grantedByFeature
            ].map(normalizeAccessPart).filter(Boolean);
        }

        function findExistingAccess(spell, candidate) {
            const accesses = spell?.accesses || [];
            const id = getAccessIdentity(candidate);
            const exact = accesses.find(access => getAccessIdentity(access) === id);
            if (exact) return exact;
            const candidateKeys = new Set(accessIdentityKeys(candidate));
            if (!candidateKeys.size) return null;
            const hits = accesses.filter(access =>
                accessIdentityKeys(access).some(key => candidateKeys.has(key))
            );
            return hits.length === 1 ? hits[0] : null;
        }

        const ACCESS_FIELDS = [
            'sourceKind',
            'sourceLabel',
            'grantedByFeature',
            'accessManager',
            'sourceDetection',
            'ddbSheetAction',
            'castingMode',
            'additionalDetections'
        ];

        function accessFromRecord(record) {
            const access = {};
            for (const key of ACCESS_FIELDS) {
                if (record?.[key] != null && record[key] !== '') {
                    access[key] = record[key];
                }
            }
            if (!access.accessManager && access.sourceLabel) {
                access.accessManager = access.sourceLabel;
            }
            return access;
        }

        function seedAccesses(record) {
            const seed = accessFromRecord(record);
            record.accesses = hasAccessIdentity(seed) ? [seed] : [];
            return record;
        }

        function mergeAccessEvidence(existing, incoming) {
            for (const key of [
                'sourceKind',
                'sourceLabel',
                'grantedByFeature',
                'accessManager',
                'ddbSheetAction',
                'castingMode'
            ]) {
                if (!existing[key] && incoming[key]) existing[key] = incoming[key];
            }
            if (
                incoming.sourceDetection &&
                incoming.sourceDetection !== existing.sourceDetection
            ) {
                const extra = existing.additionalDetections || [];
                if (!extra.includes(incoming.sourceDetection)) {
                    extra.push(incoming.sourceDetection);
                    existing.additionalDetections = extra;
                }
            }
        }

        function upsertAccess(spell, candidate) {
            if (!Array.isArray(spell.accesses)) spell.accesses = [];
            const incoming = accessFromRecord(candidate);
            if (
                spell.accesses.length === 1 &&
                isUnresolvedPlaceholder(spell.accesses[0]) &&
                hasAccessIdentity(incoming)
            ) {
                spell.accesses = [incoming];
                return spell.accesses[0];
            }
            if (!spell.accesses.length) {
                if (!hasAccessIdentity(incoming)) return null;
                spell.accesses.push(incoming);
                return spell.accesses[0];
            }
            const existing = findExistingAccess(spell, incoming);
            if (existing) {
                mergeAccessEvidence(existing, incoming);
                return existing;
            }
            if (!hasAccessIdentity(incoming)) return null;
            spell.accesses.push(incoming);
            return spell.accesses[spell.accesses.length - 1];
        }

        function topLevelAccess(spell) {
            return {
                sourceKind: spell.sourceKind,
                sourceLabel: spell.sourceLabel,
                grantedByFeature: spell.grantedByFeature,
                accessManager: spell.accessManager || spell.sourceLabel
            };
        }

        function normalizeBookSource(text) {
            return String(text || '')
                .toLowerCase()
                .replace(/['’]/g, '')
                .replace(/\s+/g, ' ')
                .replace(/,?\s*pg\.?\s*\d+.*$/i, '')
                .replace(/\s*\(\d{4}\)\s*$/g, '')
                .trim();
        }

        function sourcePageNumber(text) {
            const match = String(text || '').match(/pg\.?\s*(\d+)/i);
            return match ? Number(match[1]) : null;
        }

        function sourceSignalFromJson(record) {
            const def = record?.definition || {};
            const sourceEntry = Array.isArray(def.sources) ? def.sources[0] : null;
            const sourceText = [
                def.source,
                def.sourceName,
                def.primarySource,
                typeof def.sources === 'string' ? def.sources : null,
                sourceEntry?.name,
                sourceEntry?.description
            ].find(Boolean) || null;
            return {
                sourceText,
                page: def.sourcePageNumber || sourceEntry?.pageNumber ||
                    sourcePageNumber(sourceText),
                definitionId: def.id || null,
                moreDetailsUrl: def.moreDetailsUrl || null
            };
        }

        function sourceSignalFromSheet(row) {
            return {
                sourceText: row?.bookSource || null,
                page: sourcePageNumber(row?.bookSource),
                definitionId: row?.definitionId || null,
                moreDetailsUrl: row?.ddbUrl || null
            };
        }

        function matchesSourceSignal(spell, signal) {
            if (!spell || !signal) return false;
            if (signal.definitionId != null) {
                const id = String(signal.definitionId);
                if (id && String(spell.id) === id) return true;
                if (id && new RegExp(`(?:/|-)${escapeRegex(id)}(?:-|/|$)`).test(
                    String(spell.ddbUrl || '')
                )) {
                    return true;
                }
            }
            if (signal.moreDetailsUrl && spell.ddbUrl) {
                const url = String(signal.moreDetailsUrl);
                if (url && String(spell.ddbUrl).includes(url)) return true;
            }
            const book = normalizeBookSource(signal.sourceText);
            const spellBook = normalizeBookSource(spell.source);
            if (book && spellBook && book === spellBook) {
                const page = signal.page ?? sourcePageNumber(signal.sourceText);
                const spellPage = sourcePageNumber(spell.source);
                if (page && spellPage && page !== spellPage) return false;
                return true;
            }
            return false;
        }

        function pickPublishedDefinition(candidates, signal, contextLabel) {
            if (!candidates.length) return { match: null, reason: 'none' };
            if (candidates.length === 1) {
                return { match: candidates[0], reason: 'unique-name' };
            }
            const keyed = candidates.filter(spell =>
                matchesSourceSignal(spell, signal)
            );
            if (keyed.length === 1) {
                return { match: keyed[0], reason: 'source-signal' };
            }
            console.warn(
                `Ambiguous published spell version: ${contextLabel} ` +
                `(${candidates.length} definitions` +
                `${keyed.length ? `, ${keyed.length} source-signal hits` : ''})`
            );
            return { match: null, reason: 'ambiguous' };
        }

        function formatJsonCastingTime(activation) {
            if (!activation || activation.activationType == null) return null;
            const types = {
                1: 'action',
                2: 'no action',
                3: 'bonus action',
                4: 'reaction',
                5: 'second',
                6: 'minute',
                7: 'hour'
            };
            const unit = types[activation.activationType];
            if (!unit) return null;
            const n = activation.activationTime;
            if (n == null) return unit;
            if (unit === 'action' || unit === 'bonus action' || unit === 'reaction') {
                return n === 1 ? `1 ${unit}` : `${n} ${unit}s`;
            }
            return `${n} ${unit}${n === 1 ? '' : 's'}`;
        }

        function formatJsonDuration(duration) {
            if (!duration) return null;
            const type = duration.durationType;
            const n = duration.durationInterval;
            const unit = duration.durationUnit
                ? String(duration.durationUnit).toLowerCase()
                : '';
            if (/instant/i.test(type) || /instant/i.test(unit)) return 'Instantaneous';
            if (/permanent/i.test(type)) return 'Permanent';
            const span = n && unit ? `${n} ${unit}${n === 1 ? '' : 's'}` : null;
            if (/concentration/i.test(type)) {
                return span ? `Concentration, up to ${span}` : 'Concentration';
            }
            return span || type || null;
        }

        function formatJsonRange(range) {
            if (!range) return null;
            const origin = range.origin;
            if (origin === 'Self' && range.aoeType && range.aoeValue) {
                return `Self (${range.aoeValue}-foot ${range.aoeType})`;
            }
            if (origin === 'Self' || origin === 'Touch') return origin;
            if (range.rangeValue) return `${range.rangeValue} feet`;
            return origin || null;
        }

        function formatJsonComponents(components, material) {
            const letters = { 1: 'V', 2: 'S', 3: 'M' };
            const parts = (components || []).map(id => letters[id]).filter(Boolean);
            if (!parts.length) return null;
            let text = parts.join(', ');
            if (parts.includes('M') && material) text += `(${material})`;
            return text;
        }

        function accessCandidateFromJson(record) {
            return accessFromRecord({
                sourceKind: record.sourceKind || null,
                sourceLabel: record.sourceLabel || null,
                grantedByFeature: record.grantedByFeature || null,
                accessManager: record.sourceLabel || null,
                sourceDetection: 'character-json-supplemental'
            });
        }

        function parseRulesVersionFromText(text) {
            const blob = String(text || '');
            const has2024 = /\b2024\b|\b5\.5e\b|\bxphb\b/i.test(blob);
            const has2014 = /\b2014\b/i.test(blob);
            if (has2024 && !has2014) return '2024';
            if (has2014 && !has2024) return '2014';
            return null;
        }

        function extractLegacyFlag(item, tags, metadata) {
            if (
                item.querySelector('[data-tooltip-content="Legacy"]') ||
                item.querySelector('[aria-label="Legacy"]') ||
                item.querySelector('[title="Legacy"]')
            ) {
                return true;
            }
            const texts = [
                ...(tags || []),
                ...(metadata || []),
                ...[...item.querySelectorAll(
                    '[class*="badge"], [class*="tag"], [class*="pill"], [class*="legacy"]'
                )].map(el => normalizeText(el.textContent))
            ];
            if (texts.some(text => /^\s*legacy\s*$/i.test(String(text || '')))) {
                return true;
            }
            return null;
        }

        function extractRulesVersion(item, source, tags, metadata) {
            const sourceVersion = parseRulesVersionFromText(source);
            const legacyFlag = extractLegacyFlag(item, tags, metadata);
            const rulesVersion = sourceVersion;
            let legacy = null;
            if (legacyFlag === true) legacy = true;
            if (rulesVersion === '2024') legacy = false;
            if (rulesVersion === '2014') legacy = true;
            return { rulesVersion, legacy };
        }

        function rulesVersionFromJsonDefinition(def) {
            if (!def) return { rulesVersion: null, legacy: null, ddbDefinitionId: null };
            const sourceBlob = [
                def.source,
                def.sourceName,
                def.primarySource,
                ...(Array.isArray(def.sources)
                    ? def.sources.map(entry => entry?.name || entry?.description || '')
                    : [])
            ].join(' ');
            const rulesVersion = parseRulesVersionFromText(sourceBlob);
            let legacy = null;
            if (typeof def.isLegacy === 'boolean') legacy = def.isLegacy;
            else if (typeof def.legacy === 'boolean') legacy = def.legacy;
            // non-Legacy is explicit, but not proof of a 2024 reprint
            if (rulesVersion === '2024') legacy = false;
            if (rulesVersion === '2014') legacy = true;
            return {
                rulesVersion,
                legacy,
                ddbDefinitionId: def.id ?? null
            };
        }

        function toSupplementalSpell(record) {
            const def = record.definition || {};
            const school = typeof def.school === 'string'
                ? titleCase(def.school.toLowerCase())
                : (def.school?.name ? titleCase(String(def.school.name).toLowerCase()) : null);
            const alwaysPrepared = record.alwaysPreparedExplicit
                ? record.alwaysPrepared
                : null;
            const currentlyPrepared = record.preparedExplicit || record.alwaysPreparedExplicit
                ? record.prepared === true || record.alwaysPrepared === true
                : null;
            const originKey = [
                slug(record.name),
                record.sourceKind || record.bucket || 'grant',
                slug(record.sourceLabel || 'unknown')
            ].join('--');
            const jsonVersion = rulesVersionFromJsonDefinition(def);

            const spell = {
                id: originKey,
                name: record.name,
                level: typeof def.level === 'number' ? def.level : null,
                school,
                ritual: typeof def.ritual === 'boolean' ? def.ritual : null,
                concentration: typeof def.concentration === 'boolean'
                    ? def.concentration
                    : null,
                castingTime: formatJsonCastingTime(def.activation),
                range: formatJsonRange(def.range),
                components: formatJsonComponents(
                    def.components,
                    def.componentsDescription
                ),
                duration: formatJsonDuration(def.duration),
                attackSave: null,
                damage: null,
                source: null,
                rulesVersion: jsonVersion.rulesVersion,
                legacy: jsonVersion.legacy,
                ddbDefinitionId: jsonVersion.ddbDefinitionId,
                currentlyPrepared,
                alwaysPrepared,
                countsAgainstPrep: false,
                sourceKind: record.sourceKind || null,
                sourceLabel: record.sourceLabel || null,
                known: true,
                grantedByFeature: record.grantedByFeature || null,
                accessManager: null,
                sourceDetection: 'character-json-supplemental',
                classes: record.sourceKind === 'class' && record.sourceLabel
                    ? [record.sourceLabel]
                    : [],
                tags: Array.isArray(def.tags) ? def.tags : [],
                description: def.description
                    ? new DOMParser().parseFromString(def.description, 'text/html').body.textContent.trim()
                    : null,
                higherLevels: null,
                ddbUrl: null,
                ddbMetadata: [],
                ddbSubtitle: null,
                ddbPrepAction: null,
                jsonMatch: jsonMatchOf(record)
            };
            return seedAccesses(spell);
        }

        function collectSupplementalGrants(exported, context) {
            const added = [];
            for (const record of context?.grantedRecords || []) {
                const pool = [...exported, ...added];
                const sameName = findSameNameSpells(pool, record.name);
                if (!sameName.length) {
                    added.push(toSupplementalSpell(record));
                    continue;
                }
                const picked = pickPublishedDefinition(
                    sameName,
                    sourceSignalFromJson(record),
                    `${record.name} -> ${record.sourceLabel || '(none)'} (JSON)`
                );
                if (!picked.match) continue;
                upsertAccess(picked.match, accessCandidateFromJson(record));
            }
            return added;
        }

        // ---------- character Spells tab ----------

        function isJsonSupplemental(spell) {
            return spell?.sourceDetection === 'character-json-supplemental';
        }

        function isSheetGranted(spell) {
            return spell?.sourceDetection === 'character-spells-tab';
        }

        function isManageSpellsSpell(spell) {
            return !isJsonSupplemental(spell) && !isSheetGranted(spell);
        }

        function sheetGroupLevel(row) {
            const group = row.closest('.ct-content-group');
            if (!group) return null;
            const header = group.querySelector(
                '.ct-content-group__header, .ct-content-group__heading, ' +
                '.ct-content-group__label'
            ) || group.querySelector('[class*="content-group__header"]');
            return parseLevelToken(header?.textContent);
        }

        function collectCharacterSheetSpells() {
            const shop = getShop();
            return [...document.querySelectorAll('.ct-spells-spell')]
                .filter(row => !shop || !shop.contains(row))
                .map(row => {
                    const names = splitDisplayName(
                        row.querySelector('.ct-spells-spell__label')?.textContent
                    );
                    const sourceLabel = normalizeText(
                        row.querySelector('.ct-spells-spell__meta-item')?.textContent
                    );
                    const action = normalizeText(
                        row.querySelector('.ct-spells-spell__action')?.textContent
                    );
                    const isItemSource = !!row.querySelector(
                        '.ct-spells-spell__meta-item [class*="itemName"]'
                    );
                    return {
                        name: names.name,
                        rawName: names.rawName,
                        sourceLabel,
                        action,
                        level: sheetGroupLevel(row),
                        isItemSource
                    };
                })
                .filter(row => row.name);
        }

        function normalizeCastingMode(action) {
            const text = String(action || '').trim().toLowerCase().replace(/\s+/g, ' ');
            if (!text) return null;
            if (text === 'at will' || text === 'at-will') return 'at-will';
            if (text === 'cast') return 'cast';
            if (text === 'use') return 'use';
            return text;
        }

        function sheetSourceKind(label, context) {
            if (!label || !context) return null;
            const key = label.toLowerCase();
            if (isClassName(label)) return 'class';
            if (context.subclassNames?.has(key)) return 'subclass';
            if (context.itemNames?.has(key)) return 'item';
            if (context.featNames?.has(key)) return 'feat';
            if (context.speciesNames?.has(key)) return 'species';
            if (context.featureNames?.has(key)) return 'feature';
            return null;
        }

        function classifySheetSource(row, context) {
            if (row.isItemSource) {
                return { sourceKind: 'item', sourceLabel: row.sourceLabel };
            }
            return {
                sourceKind: sheetSourceKind(row.sourceLabel, context),
                sourceLabel: row.sourceLabel
            };
        }

        function accessCandidateFromSheet(row, classified) {
            const sourceLabel = classified.sourceLabel || null;
            const sourceKind = classified.sourceKind || null;
            return accessFromRecord({
                sourceKind,
                sourceLabel,
                grantedByFeature: sourceKind === 'feature' ? sourceLabel : null,
                accessManager: sourceLabel,
                sourceDetection: 'character-spells-tab',
                ddbSheetAction: row.action || null,
                castingMode: normalizeCastingMode(row.action)
            });
        }

        function findSheetMatch(row, exported) {
            const sameName = findSameNameSpells(exported, row.name);
            if (!sameName.length) return { match: null, add: true };

            const picked = pickPublishedDefinition(
                sameName,
                sourceSignalFromSheet(row),
                `${row.name} -> ${row.sourceLabel || '(none)'} (sheet)`
            );
            if (picked.match) return { match: picked.match, add: false };
            return { match: null, add: false };
        }

        function applyPrimarySheetFields(spell, candidate, row) {
            const primary = topLevelAccess(spell);
            const isPrimary =
                getAccessIdentity(primary) === getAccessIdentity(candidate) ||
                Boolean(findExistingAccess({ accesses: [primary] }, candidate));
            if (!isPrimary) return;
            if (row.action) {
                spell.ddbSheetAction = row.action;
                spell.castingMode = normalizeCastingMode(row.action) ||
                    spell.castingMode ||
                    null;
            }
            if (row.rawName && !spell.rawName) spell.rawName = row.rawName;
        }

        function toSheetGrantedSpell(row, classified) {
            const originKey = [
                slug(row.name),
                classified.sourceKind || 'grant',
                slug(classified.sourceLabel || 'unknown')
            ].join('--');
            const spell = {
                id: originKey,
                name: row.name,
                rawName: row.rawName || null,
                level: typeof row.level === 'number' ? row.level : null,
                school: null,
                ritual: null,
                concentration: null,
                castingTime: null,
                range: null,
                components: null,
                duration: null,
                attackSave: null,
                damage: null,
                source: null,
                rulesVersion: null,
                legacy: null,
                ddbDefinitionId: null,
                currentlyPrepared: false,
                alwaysPrepared: false,
                countsAgainstPrep: false,
                sourceKind: classified.sourceKind,
                sourceLabel: classified.sourceLabel,
                known: false,
                grantedByFeature: classified.sourceKind === 'feature'
                    ? classified.sourceLabel
                    : null,
                accessManager: null,
                sourceDetection: 'character-spells-tab',
                classes: [],
                tags: [],
                description: null,
                higherLevels: null,
                ddbUrl: null,
                ddbMetadata: [],
                ddbSubtitle: null,
                ddbPrepAction: null,
                ddbSheetAction: row.action || null,
                castingMode: normalizeCastingMode(row.action),
                jsonMatch: null
            };
            if (!spell.rawName) delete spell.rawName;
            return seedAccesses(spell);
        }

        function reconcileCharacterSheetSpells(exported, sheetRows, context) {
            const added = [];
            let enrichedCount = 0;
            let accessSourceUnresolvedCount = 0;

            if (!sheetRows.length) {
                if (!exported.length) console.warn(
                    `${LOG}: No Character Spells tab rows found. ` +
                    'Select the Spells tab, then open Manage Spells before exporting.'
                );
                return {
                    added,
                    enrichedCount,
                    accessSourceUnresolvedCount,
                    sheetCount: 0
                };
            }

            for (const row of sheetRows) {
                const classified = classifySheetSource(row, context);
                if (!classified.sourceKind) accessSourceUnresolvedCount += 1;

                const decision = findSheetMatch(row, [...exported, ...added]);
                if (decision.add) {
                    if (!classified.sourceKind) {
                        console.warn(
                            `Character Spells unresolved source: ${row.name} -> ` +
                            `${row.sourceLabel || '(none)'}`
                        );
                    }
                    added.push(toSheetGrantedSpell(row, classified));
                    continue;
                }
                if (decision.match) {
                    const candidate = accessCandidateFromSheet(row, classified);
                    upsertAccess(decision.match, candidate);
                    applyPrimarySheetFields(decision.match, candidate, row);
                    if (row.rawName && !decision.match.rawName) {
                        decision.match.rawName = row.rawName;
                    }
                    enrichedCount += 1;
                }
            }

            if (added.length) {
                console.log(
                    'Character Spells supplemental:\n' +
                    added.map(spell =>
                        `${spell.name} -> ${spell.sourceLabel || '(none)'} -> ` +
                        `${spell.sourceKind || 'unresolved'} -> ` +
                        `${spell.ddbSheetAction || ''}`
                    ).join('\n')
                );
            } else {
                console.log(`${LOG}: no Character Spells tab grants to add.`);
            }

            return {
                added,
                enrichedCount,
                accessSourceUnresolvedCount,
                sheetCount: sheetRows.length
            };
        }

        // ---------- preparation metadata ----------

        function parsePrepFraction(text) {
            const match = String(text || '').match(/(\d+)\s*\/\s*(\d+)/);
            if (!match) return { used: null, max: null };
            return { used: Number(match[1]), max: Number(match[2]) };
        }

        function extractDomPrepBudgets() {
            return [...document.querySelectorAll('.ct-class-spell-manager')].map(manager => {
                const name = normalizeText(
                    manager.querySelector('.ct-class-spell-manager__heading')?.textContent
                );
                const spellsInfo = normalizeText(
                    manager.querySelector(
                        '.ct-class-spell-manager__info-entry--spells'
                    )?.textContent
                );
                const cantripsInfo = normalizeText(
                    manager.querySelector(
                        '.ct-class-spell-manager__info-entry--cantrips'
                    )?.textContent
                );
                const prep = parsePrepFraction(spellsInfo);
                const known = String(spellsInfo || '').match(/\((\d+)\s*Known\)/i);
                const cantrips = String(cantripsInfo || '').match(/(\d+)/);
                return {
                    name,
                    preparedUsed: prep.used,
                    preparedMax: prep.max,
                    knownCount: known ? Number(known[1]) : null,
                    cantripsKnown: cantrips ? Number(cantrips[1]) : null,
                    rawSpells: spellsInfo,
                    rawCantrips: cantripsInfo
                };
            }).filter(entry => entry.name);
        }

        function jsonPrepBudget(cls) {
            const level = Number(cls.level) || 0;
            const rules = cls.definition?.spellRules || {};
            const preparedMax = Array.isArray(rules.levelPreparedSpellMaxes)
                ? rules.levelPreparedSpellMaxes[level] ?? null
                : null;
            const cantripsMax = Array.isArray(rules.levelCantripsKnownMaxes)
                ? rules.levelCantripsKnownMaxes[level] ?? null
                : null;
            return {
                name: cls.definition?.name || null,
                subclass: stripSourceTag(cls.subclassDefinition?.name),
                level,
                preparedMaxFromJson: preparedMax,
                cantripsMaxFromJson: cantripsMax
            };
        }

        function buildPreparationMetadata(context, spells) {
            const domBudgets = extractDomPrepBudgets();
            const jsonClasses = (context?.classes || []).map(jsonPrepBudget);
            const classes = [];
            const names = new Set([
                ...domBudgets.map(entry => entry.name).filter(Boolean),
                ...jsonClasses.map(entry => entry.name).filter(Boolean)
            ]);

            for (const name of names) {
                const dom = domBudgets.find(entry => entry.name === name) || {};
                const json = jsonClasses.find(entry => entry.name === name) || {};
                const classSpells = spells.filter(spell =>
                    spell.accessManager === name ||
                    (spell.sourceKind === 'class' && spell.sourceLabel === name)
                );
                const counted = classSpells.filter(spell => spell.countsAgainstPrep);
                classes.push({
                    name,
                    subclass: json.subclass || null,
                    level: json.level || null,
                    preparedUsed: dom.preparedUsed,
                    preparedMax: dom.preparedMax ?? json.preparedMaxFromJson ?? null,
                    preparedMaxFromJson: json.preparedMaxFromJson ?? null,
                    knownCount: dom.knownCount,
                    cantripsKnown: dom.cantripsKnown,
                    cantripsMax: json.cantripsMaxFromJson ?? null,
                    countedFromExport: counted.length,
                    rawSpells: dom.rawSpells || null,
                    rawCantrips: dom.rawCantrips || null
                });
            }

            const notes = [
                'currentlyPrepared, alwaysPrepared, and countsAgainstPrep come from Manage Spells row actions (Unprepare / Prepare / Always Prepared / Learn / Delete).',
                'source is the book source. sourceKind/sourceLabel is why this character has the spell. Top-level access fields remain the primary/base access for compatibility.',
                'countsAgainstPrep is true only for leveled spells with an Unprepare button. Always Prepared, cantrips, and unprepared rows are false.',
                'Always Prepared rows may keep sourceKind/sourceLabel unresolved. That is enough to exclude them from the prep decision pool.',
                'accesses[] lists each distinct access route. Access identity (sourceKind/sourceLabel/accessManager/grantedByFeature) is separate from detection provenance (sourceDetection).',
                'The same access observed through multiple detection paths is merged into one route. Original sourceDetection is preserved; later paths may add additionalDetections and sheet action data.',
                'Top-level ddbSheetAction and castingMode reflect the primary/base access only. Per-route actions live on accesses[].',
                'Unresolved Manage Spells detection is not an access route. accesses[] is only seeded when sourceLabel or grantedByFeature identifies a real route.',
                'sourceDetection character-json-supplemental means the spell was granted on the character but missing from Manage Spells. Descriptions may come from character JSON.',
                'sourceDetection character-spells-tab means the spell was visible on the character sheet Spells tab but not in Manage Spells. It is granted magic, not a preparation candidate.',
                'Trailing display artifacts such as Shillelagh* are normalized for matching; rawName keeps the original label.',
                'If a JSON or Spells-tab grant matches multiple published versions of the same spell name and no book/source signal uniquely identifies one, that access is left unassigned.',
                'characterSheetAccessSourceUnresolvedCount counts Spells-tab rows whose access sourceKind could not be classified. It is not an unprocessed-row count.',
                'George\'s displayed budget is Prepared Spells used/max from .ct-class-spell-manager__info-entry--spells when that node is present.'
            ];
            if (context?.limitations?.length) notes.push(...context.limitations);
            if (!domBudgets.some(entry => entry.preparedMax != null)) {
                notes.push(
                    'No Prepared Spells: N/M readout was found in the DOM. Open Known Spells before exporting to capture the live budget.'
                );
            }

            return {
                characterName: context?.characterName || null,
                characterJsonLoaded: Boolean(context?.loaded),
                characterJsonEndpoint: context?.endpoint || null,
                characterJsonError: context?.error || null,
                characterJsonSpellNames: context?.jsonSpellCount ?? 0,
                classes,
                notes
            };
        }

        function findJsonDefinitionForSpell(spell, context) {
            const hits = context?.byName?.get(String(spell.name || '').toLowerCase()) || [];
            if (!hits.length) return null;
            if (hits.length === 1) return hits[0];
            const keyed = hits.filter(hit =>
                matchesSourceSignal(spell, sourceSignalFromJson(hit))
            );
            if (keyed.length === 1) return keyed[0];
            return null;
        }

        function enrichSpellsFromJson(spells, context) {
            if (!context?.loaded) return;
            for (const spell of spells) {
                const record = findJsonDefinitionForSpell(spell, context);
                const def = record?.definition;
                if (!def) continue;
                if (emptyValue(spell.range)) {
                    const formatted = formatJsonRange(def.range);
                    if (formatted) spell.range = formatted;
                }
                if (spell.ddbDefinitionId == null && def.id != null) {
                    spell.ddbDefinitionId = def.id;
                }
                if (!spell.ddbUrl && def.moreDetailsUrl) {
                    spell.ddbUrl = def.moreDetailsUrl;
                }
                const fromJson = rulesVersionFromJsonDefinition(def);
                if (spell.legacy == null && fromJson.legacy != null) {
                    spell.legacy = fromJson.legacy;
                }
                if (!spell.rulesVersion && fromJson.rulesVersion) {
                    spell.rulesVersion = fromJson.rulesVersion;
                }
            }
        }

        function extractSpell(item) {
            const rawLines = getRawLines(item);
            const lines = rawLines.filter(Boolean);
            const names = splitDisplayName(extractName(item));
            const name = names.name;
            const metadata = extractHeaderMetadata(item);
            const subtitle = extractSubtitle(item, lines, metadata);
            let source = extractKeyedField(rawLines, 'Source');
            let description = extractDescription(item);
            const peeled = peelSourceFromDescription(source, description);
            source = peeled.source;
            const split = splitDescriptionAndHigher(peeled.description);
            description = split.description;
            const higherLevels = split.higherLevels;
            const ddbUrl = extractDdbUrl(item);
            const tags = extractTags(item);
            const duration = extractKeyedField(rawLines, 'Duration');
            const classes = extractClasses(item, tags, rawLines);
            const level = extractLevel(item, subtitle, metadata);
            const prep = extractPrepState(item, level);
            const access = resolveAccessSource(
                item,
                name,
                prep,
                rawLines,
                characterContext
            );
            const version = extractRulesVersion(item, source, tags, metadata);

            const spell = {
                id: extractId(ddbUrl, name, source),
                name,
                rawName: names.rawName || undefined,
                level,
                school: extractSchool(subtitle, metadata),
                ritual: extractRitual(item, subtitle, duration, tags),
                concentration: extractConcentration(item, duration, subtitle),
                castingTime: extractKeyedField(rawLines, 'Casting Time'),
                range: extractKeyedField(rawLines, 'Range'),
                components: extractKeyedField(rawLines, 'Components'),
                duration,
                attackSave: extractKeyedField(rawLines, 'Attack/Save'),
                damage: extractKeyedField(rawLines, 'Damage'),
                source,
                rulesVersion: version.rulesVersion,
                legacy: version.legacy,
                ddbDefinitionId: null,
                currentlyPrepared: prep.currentlyPrepared,
                alwaysPrepared: prep.alwaysPrepared,
                countsAgainstPrep: access.countsAgainstPrep,
                sourceKind: access.sourceKind,
                sourceLabel: access.sourceLabel,
                known: prep.known,
                grantedByFeature: access.grantedByFeature,
                accessManager: access.accessManager,
                sourceDetection: access.sourceDetection,
                classes,
                tags,
                description,
                higherLevels,
                ddbUrl,
                ddbMetadata: metadata,
                ddbSubtitle: subtitle,
                ddbPrepAction: prep.action,
                jsonMatch: access.jsonMatch
            };
            if (!spell.rawName) delete spell.rawName;
            return seedAccesses(spell);
        }

        // ---------- load all ----------

        async function waitForCountIncrease(previousCount, timeout = 8000) {
            const start = Date.now();
            while (Date.now() - start < timeout) {
                throwIfAborted();
                if (getItemCount() > previousCount) return true;
                await sleep(200);
            }
            return false;
        }

        async function waitWhileDisabled(timeout = 8000) {
            const start = Date.now();
            while (Date.now() - start < timeout) {
                throwIfAborted();
                const s = loadMoreState();
                if (s.status !== 'disabled') return s;
                await sleep(250);
            }
            return loadMoreState();
        }

        function describeShop(shop) {
            if (!shop) return { found: false };
            return {
                found: true,
                tag: shop.tagName,
                className: classText(shop).slice(0, 200),
                items: getItemNodes(shop).length,
                loadMore: findLoadMoreIn(shop) ? 'yes' : 'no'
            };
        }

        async function loadAllSpells(setLabel) {
            shopCache = null;

            try {
                const shop = getShop();
                console.log(`${LOG}: shop`, describeShop(shop));
                let previousCount = getItemCount();
                let stallClicks = 0;

                if (!previousCount && loadMoreState().status === 'missing') {
                    console.warn(
                        `${LOG}: No spell rows found. Open Manage Spells → Add Spells first.`
                    );
                }

                while (true) {
                    throwIfAborted();
                    let s = loadMoreState();

                    if (s.status === 'disabled') {
                        setLabel(`Loading... ${getItemCount()} spells`);
                        s = await waitWhileDisabled();
                    }

                    if (s.status === 'missing') {
                        await sleep(1200);
                        throwIfAborted();
                        s = loadMoreState();
                        if (s.status === 'missing') break;
                        continue;
                    }

                    if (s.status === 'disabled') {
                        stallClicks += 1;
                        if (stallClicks >= 3) break;
                        continue;
                    }

                    setLabel(`Loading... ${getItemCount()} spells`);
                    console.log(`${LOG}: ${getItemCount()} spells loaded`);
                    s.button.click();

                    const grew = await waitForCountIncrease(previousCount);
                    if (grew) {
                        previousCount = getItemCount();
                        stallClicks = 0;
                        await sleep(400);
                        continue;
                    }

                    stallClicks += 1;
                    if (stallClicks >= 3) {
                        console.warn(`${LOG}: Load More stalled; stopping pagination.`);
                        break;
                    }
                }

                const total = getItemCount();
                setLabel(total ? `✓ ${total} SPELLS LOADED` : 'NO SPELLS FOUND');
                console.log(`${LOG}: Finished. ${total} spells loaded.`);
            } catch (error) {
                if (isAbortError(error)) {
                    setLabel(`Aborted · ${getItemCount()} spells`);
                } else {
                    throw error;
                }
            }
        }

        // ---------- export ----------

        async function expandItemAt(index, visibleName) {
            for (let attempt = 1; attempt <= 3; attempt++) {
                throwIfAborted();
                const item = getItemAt(index);
                if (!item) {
                    throw new Error('Spell node disappeared');
                }
                if (!isCollapsed(item) || hasDetailBody(item)) {
                    return item;
                }
                if (attempt > 1) {
                    console.log(`${LOG}: Retry ${attempt}/3 expanding ${visibleName}`);
                    await sleep(300);
                }
                item.scrollIntoView({ block: 'center', behavior: 'auto' });
                await sleep(150);
                const current = getItemAt(index) || item;
                const header = getHeader(current);
                if (!header) {
                    if (attempt === 3) {
                        throw new Error('Could not find spell header');
                    }
                    continue;
                }
                header.click();
                const expanded = await waitForExpanded(getItemAt(index) || current);
                if (expanded) return getItemAt(index) || current;
            }
            throw new Error('Timed out expanding spell');
        }

        function hasSheetSpells() {
            return [...document.querySelectorAll('.ct-spells-spell')].some(row =>
                row.getClientRects().length > 0
            );
        }

        function downloadSpellExport(results, errors, counts = {}) {
            const who = fileSafeName(
                characterContext?.characterName,
                characterIdFromUrl() || 'character'
            );
            const supplemental = results.filter(isJsonSupplemental);
            const sheetGranted = results.filter(isSheetGranted);
            const fromDom = results.filter(isManageSpellsSpell);
            const unresolvedSourceCount = results.filter(spell =>
                spell.sourceDetection === 'unresolved'
            ).length;
            downloadJSON(
                {
                    metadata: {
                        source: fromDom.length ? 'D&D Beyond Manage Spells' : 'D&D Beyond Character Spells',
                        characterId: characterIdFromUrl(),
                        scriptVersion: SCRIPT_VERSION,
                        characterName: characterContext?.characterName || null,
                        exportedAt: new Date().toISOString(),
                        pageUrl: location.href,
                        itemCount: results.length,
                        domSpellCount: counts.domSpellCount ?? fromDom.length,
                        supplementalGrantedSpellCount:
                            counts.supplementalGrantedSpellCount ?? supplemental.length,
                        characterSheetSpellCount: counts.characterSheetSpellCount ?? 0,
                        characterSheetGrantedSpellCount:
                            counts.characterSheetGrantedSpellCount ?? sheetGranted.length,
                        characterSheetEnrichedCount:
                            counts.characterSheetEnrichedCount ?? 0,
                        characterSheetAccessSourceUnresolvedCount:
                            counts.characterSheetAccessSourceUnresolvedCount ?? 0,
                        finalSpellCount: results.length,
                        unresolvedSourceCount,
                        errorCount: errors.length,
                        preparation: buildPreparationMetadata(
                            characterContext,
                            results
                        )
                    },
                    spells: results,
                    errors
                },
                `ddb-spell-pool-${who}-${exportStamp()}.json`
            );
        }

        async function exportSpells(setLabel) {
            if (loadMoreState().status === 'enabled') {
                alert(
                    'There are still more spells available. Click LOAD ALL SPELLS first.'
                );
                return;
            }

            const total = getItemCount();
            shopCache = null;
            characterContext = null;

            const results = [];
            const errors = [];
            let sheetRows = [];

            try {
                setLabel('Loading character data...');
                const fetched = await fetchCharacterData();
                characterContext = buildCharacterContext(
                    fetched.data,
                    fetched.endpoint,
                    fetched.error
                );
                console.log(`${LOG}: character JSON`, {
                    loaded: characterContext.loaded,
                    endpoint: characterContext.endpoint,
                    spellNames: characterContext.jsonSpellCount,
                    error: characterContext.error
                });

                sheetRows = collectCharacterSheetSpells();
                console.log(`${LOG}: Character Spells tab`, { count: sheetRows.length });

                for (let i = 0; i < getItemCount(); i++) {
                    throwIfAborted();
                    const item = getItemAt(i);
                    if (!item) {
                        errors.push({
                            name: `Spell ${i + 1}`,
                            error: 'Spell node disappeared'
                        });
                        continue;
                    }

                    const visibleName = extractName(item) || `Spell ${i + 1}`;
                    setLabel(`Exporting ${i + 1}/${getItemCount()}`);
                    console.log(`${LOG}: ${i + 1}/${getItemCount()} - ${visibleName}`);

                    try {
                        await expandItemAt(i, visibleName);
                        const data = extractSpell(getItemAt(i) || item);
                        results.push(data);
                        console.log('Extracted:', data);
                    } catch (error) {
                        if (isAbortError(error)) throw error;
                        console.error(`${LOG} failed on ${visibleName}:`, error);
                        errors.push({
                            name: visibleName,
                            error: error?.message || String(error)
                        });
                    }

                    await sleep(100);
                }

                const supplemental = collectSupplementalGrants(
                    results,
                    characterContext
                );
                if (supplemental.length) {
                    console.log(
                        `${LOG}: supplemental granted spells`,
                        supplemental.map(spell => ({
                            name: spell.name,
                            sourceKind: spell.sourceKind,
                            sourceLabel: spell.sourceLabel,
                            bucket: spell.jsonMatch?.bucket
                        }))
                    );
                    results.push(...supplemental);
                } else {
                    console.log(`${LOG}: no supplemental granted spells to add.`);
                }

                const sheetReconcile = reconcileCharacterSheetSpells(
                    results,
                    sheetRows,
                    characterContext
                );
                results.push(...sheetReconcile.added);
                enrichSpellsFromJson(results, characterContext);

                if (!results.length) {
                    setLabel('NO SPELLS FOUND');
                    alert(
                        'No spells were found to export. Open the Spells tab so granted spells are visible.'
                    );
                    return;
                }

                downloadSpellExport(results, errors, {
                    domSpellCount: results.filter(isManageSpellsSpell).length,
                    supplementalGrantedSpellCount: supplemental.length,
                    characterSheetSpellCount: sheetRows.length,
                    characterSheetGrantedSpellCount: sheetReconcile.added.length,
                    characterSheetEnrichedCount: sheetReconcile.enrichedCount,
                    characterSheetAccessSourceUnresolvedCount:
                        sheetReconcile.accessSourceUnresolvedCount
                });

                const unresolved = results.filter(spell =>
                    spell.sourceDetection === 'unresolved'
                );
                if (unresolved.length) {
                    console.warn(
                        `${LOG}: ${unresolved.length} spell(s) have ` +
                        'unresolved sourceKind/sourceLabel (often Always Prepared grants).',
                        unresolved.map(spell => spell.name)
                    );
                }

                setLabel(`✓ EXPORTED ${results.length} SPELLS`);
                console.log(
                    `${LOG}: Export complete. ` +
                    `${results.filter(isManageSpellsSpell).length} from Manage Spells, ` +
                    `${supplemental.length} JSON grants, ` +
                    `${sheetReconcile.added.length} Character Spells grants, ` +
                    `${results.length} total, ${errors.length} errors.`
                );
            } catch (error) {
                if (isAbortError(error)) {
                    if (results.length) {
                        downloadSpellExport(results, errors, {
                            domSpellCount: results.filter(isManageSpellsSpell).length,
                            supplementalGrantedSpellCount:
                                results.filter(isJsonSupplemental).length,
                            characterSheetSpellCount: sheetRows.length,
                            characterSheetGrantedSpellCount:
                                results.filter(isSheetGranted).length,
                            characterSheetEnrichedCount: 0,
                            characterSheetAccessSourceUnresolvedCount: 0
                        });
                    }
                    setLabel(`Aborted · ${results.length} exported`);
                } else {
                    throw error;
                }
            }
        }

        return {
            id: 'spells',
            title: 'Spells',
            isAvailable: () => Boolean(getShop() || hasSheetSpells()),
            isActionAvailable: key => key === 'load' ? Boolean(getShop()) : true,
            onMutation: () => { shopCache = null; },
            actions: [
                { key: 'load', label: 'LOAD ALL SPELLS', color: '#b7282e', run: loadAllSpells },
                { key: 'export', label: 'EXPORT SPELLS', color: '#246b39', run: exportSpells }
            ]
        };
    })();

    // ============================================================
    // UI: one panel, sections appear only when their view is open
    // ============================================================

    const MODULES = [
        characterModule,
        equipmentModule,
        myInventoryModule,
        partyInventoryModule,
        spellModule
    ];

    let ui = null;
    const shell = { kind: 'idle', message: '', progressLabel: '' };
    let statusTimer = null;
    let dragSessions = [];

    const SIDEBAR_TIP = 'Set the side panel to Fixed and click the lock so it stays open while the script works.';

    const HELP = [
        {
            title: 'Character (full sheet JSON)',
            steps: [
                'Open any character sheet. No side panel needed.',
                'Click EXPORT CHARACTER JSON. Saves everything D&D Beyond has for the character.'
            ]
        },
        {
            title: 'Spells',
            steps: [
                'Select the Spells tab on the sheet first (granted spells are read from it).',
                'For granted spells only, click EXPORT SPELLS directly. Character JSON also supplies item grants.',
                'Click Manage Spells when the character has a spell list to load.',
                SIDEBAR_TIP,
                'Open Known Spells if you want the prepared budget captured.',
                'Click LOAD ALL SPELLS, wait for ✓, then EXPORT SPELLS.'
            ]
        },
        {
            title: 'My Inventory / Party Inventory',
            steps: [
                'Go to the Inventory tab and click Manage Inventory.',
                SIDEBAR_TIP,
                'Make sure the My Inventory or Party Inventory heading is showing.',
                'Click EXPORT MY INVENTORY or EXPORT PARTY INVENTORY. Bags open automatically.'
            ]
        },
        {
            title: 'Equipment Catalog (loot pool)',
            steps: [
                'Go to the Inventory tab, click Manage Inventory, and select Add Items.',
                SIDEBAR_TIP,
                'Click LOAD ALL ITEMS. It selects every item type, then pages through Load More.',
                'Wait for the check mark, then click EXPORT ITEM CATALOG.'
            ]
        },
        {
            title: 'Tips',
            steps: [
                'Leave the tab in front while exporting; background tabs slow down.',
                'ABORT stops a run and still downloads what was exported so far.',
                'Each export saves one JSON file to your Downloads folder.'
            ]
        }
    ];

    function buildHelpBox() {
        const box = document.createElement('div');
        Object.assign(box.style, {
            display: 'none',
            flexDirection: 'column',
            gap: '8px',
            maxWidth: '300px',
            maxHeight: '60vh',
            overflowY: 'auto',
            padding: '8px',
            background: 'rgba(255,255,255,.06)',
            borderRadius: '6px',
            fontSize: '12px',
            lineHeight: '1.4'
        });
        for (const section of HELP) {
            const heading = document.createElement('div');
            heading.textContent = section.title.toUpperCase();
            Object.assign(heading.style, {
                fontSize: '10px',
                fontWeight: 'bold',
                letterSpacing: '.08em',
                opacity: '.8'
            });
            const list = document.createElement('ol');
            Object.assign(list.style, { margin: '2px 0 0', paddingLeft: '18px' });
            for (const step of section.steps) {
                const li = document.createElement('li');
                li.textContent = step;
                li.style.marginBottom = '2px';
                list.appendChild(li);
            }
            const wrap = document.createElement('div');
            wrap.append(heading, list);
            box.appendChild(wrap);
        }
        return box;
    }

    function makeResetButton() {
        const resetButton = document.createElement('button');
        resetButton.type = 'button';
        resetButton.textContent = 'Reset position';
        Object.assign(resetButton.style, {
            display: 'none',
            padding: '6px 8px',
            background: 'transparent',
            color: 'white',
            border: '1px solid rgba(255,255,255,.4)',
            borderRadius: '4px',
            cursor: 'pointer',
            fontSize: '12px',
            fontWeight: 'bold'
        });
        resetButton.addEventListener('click', () => resetPosition());
        return resetButton;
    }

    function toggleHelp(force) {
        if (!ui) return;
        ui.helpOpen = typeof force === 'boolean' ? force : !ui.helpOpen;
        ui.helpBox.style.display = ui.helpOpen ? 'flex' : 'none';
        ui.resetButton.style.display = ui.helpOpen ? 'block' : 'none';
        ui.helpButton.style.background = ui.helpOpen ? 'rgba(255,255,255,.25)' : 'transparent';
        // Help changes the panel height. Fixed top/left would otherwise grow it off screen.
        syncPosition();
    }

    function readCollapsed() {
        try {
            // Missing key is a fresh install: stay collapsed until the user opens it.
            return localStorage.getItem(COLLAPSE_KEY) !== '0';
        } catch {
            return true;
        }
    }

    function writeCollapsed(value) {
        try {
            localStorage.setItem(COLLAPSE_KEY, value ? '1' : '0');
        } catch {
            /* storage unavailable; collapse just won't persist */
        }
    }

    function makeButton(text, background) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = text;
        Object.assign(button.style, {
            padding: '9px 14px',
            background,
            color: 'white',
            border: '2px solid white',
            borderRadius: '6px',
            fontWeight: 'bold',
            fontSize: '12px',
            cursor: 'pointer',
            boxShadow: '0 2px 8px rgba(0,0,0,.4)',
            textAlign: 'center'
        });
        return button;
    }

    function setActionLabel(moduleId, key, text) {
        const button = ui?.sections.get(moduleId)?.buttons.get(key);
        if (button) button.textContent = text;
    }

    function resetSectionLabels(module) {
        for (const action of module.actions) {
            setActionLabel(module.id, action.key, action.label);
        }
    }

    function setBusyUi(busy, moduleId, actionKey) {
        if (!ui) return;
        for (const [id, section] of ui.sections) {
            for (const [key, button] of section.buttons) {
                button.disabled = busy;
                const running = id === moduleId && key === actionKey;
                button.style.opacity = busy && !running ? '0.5' : '1';
                button.style.cursor = busy ? 'default' : 'pointer';
            }
        }
        ui.abortButton.style.display = busy ? 'block' : 'none';
        ui.abortButton.disabled = !busy;
        ui.abortButton.textContent = 'ABORT';
    }

    async function runJob(module, action) {
        if (state.busy) return;
        state.busy = true;
        state.aborted = false;
        state.job = { moduleId: module.id, key: action.key };
        shell.progressLabel = '';
        setStatus('running');
        setBusyUi(true, module.id, action.key);
        let failure = null;
        try {
            await action.run(text => {
                shell.progressLabel = text;
                setActionLabel(module.id, action.key, text);
            });
        } catch (error) {
            if (isAbortError(error)) state.aborted = true;
            else {
                failure = error;
                console.error(`${module.title}:`, error);
            }
        } finally {
            const wasAborted = state.aborted;
            const label = shell.progressLabel || '';
            state.busy = false;
            state.aborted = false;
            state.job = null;
            setBusyUi(false);
            if (wasAborted) setStatus('idle');
            else if (failure) setStatus('error', failure.message || String(failure));
            else if (/^✓/.test(label)) setStatus('success');
            else if (/✗|FAILED/i.test(label)) setStatus('error', label);
            else setStatus('idle');
            refreshPanel();
        }
    }

    const EXPORT_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="M7 11l5 5 5-5"/><path d="M4 21h16"/></svg>';
    const CHECK_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l5 5L20 7"/></svg>';
    const SUCCESS_MS = 1600;

    function ensureStyle() {
        if (document.getElementById('ddb-aio-exporter-style')) return;
        const style = document.createElement('style');
        style.id = 'ddb-aio-exporter-style';
        style.textContent = [
            '@keyframes ddb-aio-spin { to { transform: rotate(360deg); } }',
            `#${PANEL_ID} .ddb-aio-spin {`,
            'width: 16px; height: 16px; box-sizing: border-box;',
            'border: 2px solid rgba(255,255,255,.35); border-top-color: #fff;',
            'border-radius: 50%; animation: ddb-aio-spin .7s linear infinite;',
            '}'
        ].join('');
        (document.head || document.documentElement).appendChild(style);
    }

    function readPosition() {
        try {
            const data = JSON.parse(localStorage.getItem(POSITION_KEY) || 'null');
            if (!data || !Number.isFinite(data.left) || !Number.isFinite(data.top)) return null;
            return { left: data.left, top: data.top };
        } catch {
            return null;
        }
    }

    function writePosition(left, top) {
        try {
            localStorage.setItem(POSITION_KEY, JSON.stringify({
                left: Math.round(left),
                top: Math.round(top)
            }));
        } catch {
            /* storage unavailable; position just won't persist */
        }
    }

    function findDiceButton() {
        const selectors = [
            '[data-testid="dice-button"]',
            '[data-testid="dice-fab"]',
            'button[aria-label="Dice" i]',
            'button[aria-label*="dice" i]',
            '[class*="dice-toolbar"] button',
            '[class*="DiceToolbar"] button',
            '[class*="integrated-dice"] button'
        ];
        const seen = new Set();
        const candidates = [];
        for (const selector of selectors) {
            let nodes;
            try {
                nodes = document.querySelectorAll(selector);
            } catch {
                continue;
            }
            for (const node of nodes) {
                if (seen.has(node) || node.closest(`#${PANEL_ID}`)) continue;
                seen.add(node);
                const rect = node.getBoundingClientRect();
                if (rect.width < 24 || rect.height < 24) continue;
                if (rect.bottom < window.innerHeight * 0.45) continue;
                let fixed = false;
                for (let el = node; el && el !== document.documentElement; el = el.parentElement) {
                    const pos = getComputedStyle(el).position;
                    if (pos === 'fixed' || pos === 'sticky') {
                        fixed = true;
                        break;
                    }
                }
                candidates.push({ rect, fixed });
            }
        }
        const pool = candidates.some(item => item.fixed)
            ? candidates.filter(item => item.fixed)
            : candidates;
        pool.sort((a, b) => (b.rect.bottom - a.rect.bottom) || (b.rect.right - a.rect.right));
        return pool[0]?.rect || null;
    }

    function defaultAnchor() {
        const dice = findDiceButton();
        if (dice) {
            return {
                left: dice.left + (dice.width - LAUNCHER_SIZE) / 2,
                top: dice.top - DICE_GAP - LAUNCHER_SIZE
            };
        }
        const diceSize = 56;
        const diceMargin = 20;
        return {
            left: window.innerWidth - diceMargin - LAUNCHER_SIZE,
            top: window.innerHeight - diceMargin - diceSize - DICE_GAP - LAUNCHER_SIZE
        };
    }

    function panelSize() {
        const rect = ui.panel.getBoundingClientRect();
        return {
            width: rect.width || LAUNCHER_SIZE,
            height: rect.height || LAUNCHER_SIZE
        };
    }

    function clampPosition(left, top, width, height) {
        const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN);
        const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN);
        return {
            left: Math.round(Math.min(Math.max(VIEWPORT_MARGIN, left), maxLeft)),
            top: Math.round(Math.min(Math.max(VIEWPORT_MARGIN, top), maxTop))
        };
    }

    function applyPosition(left, top) {
        const { width, height } = panelSize();
        const next = clampPosition(left, top, width, height);
        ui.panel.style.left = `${next.left}px`;
        ui.panel.style.top = `${next.top}px`;
        ui.panel.style.right = 'auto';
        ui.panel.style.bottom = 'auto';
        return next;
    }

    function placeDefault() {
        const anchor = defaultAnchor();
        const { height } = panelSize();
        const top = anchor.top - Math.max(0, height - LAUNCHER_SIZE);
        return applyPosition(anchor.left, top);
    }

    function syncPosition() {
        if (!ui || ui.interacting) return;
        const saved = readPosition();
        if (saved) applyPosition(saved.left, saved.top);
        else placeDefault();
    }

    function watchPanelSize() {
        ui.sizeObserver?.disconnect();
        if (typeof ResizeObserver !== 'function') return;
        let seenWidth = -1;
        let seenHeight = -1;
        ui.sizeObserver = new ResizeObserver(() => {
            const rect = ui?.panel?.getBoundingClientRect();
            if (!rect) return;
            const width = Math.round(rect.width);
            const height = Math.round(rect.height);
            if (width === seenWidth && height === seenHeight) return;
            seenWidth = width;
            seenHeight = height;
            syncPosition();
        });
        ui.sizeObserver.observe(ui.panel);
    }

    function resetPosition() {
        try {
            localStorage.removeItem(POSITION_KEY);
        } catch {
            /* ignore */
        }
        placeDefault();
    }

    function onResize() {
        if (!ui || ui.interacting) return;
        const saved = readPosition();
        if (!saved) {
            placeDefault();
            return;
        }
        const next = applyPosition(saved.left, saved.top);
        if (next.left !== saved.left || next.top !== saved.top) {
            writePosition(next.left, next.top);
        }
    }

    function renderStatus() {
        if (!ui) return;
        const kind = shell.kind;
        ui.launcher.dataset.status = kind;
        if (kind === 'running') {
            const spin = document.createElement('span');
            spin.className = 'ddb-aio-spin';
            spin.setAttribute('aria-hidden', 'true');
            ui.glyph.replaceChildren(spin);
        } else {
            ui.glyph.innerHTML = kind === 'success' ? CHECK_ICON : EXPORT_ICON;
        }
        ui.badge.style.display = kind === 'error' ? 'block' : 'none';
        const showError = kind === 'error';
        ui.errorNote.style.display = showError ? 'block' : 'none';
        ui.errorNote.textContent = showError ? shell.message : '';
    }

    function setStatus(kind, message = '') {
        clearTimeout(statusTimer);
        shell.kind = kind;
        shell.message = message || '';
        renderStatus();
        if (kind === 'success') {
            statusTimer = setTimeout(() => {
                if (shell.kind === 'success') setStatus('idle');
            }, SUCCESS_MS);
        }
    }

    function applyChrome() {
        const collapsed = ui.collapsed;
        ui.launcher.style.display = collapsed ? 'grid' : 'none';
        ui.sheet.style.display = collapsed ? 'none' : 'flex';
        ui.launcher.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
        Object.assign(ui.panel.style, collapsed ? {
            width: 'fit-content',
            padding: '0',
            gap: '0',
            minWidth: '0',
            background: 'transparent',
            border: 'none',
            boxShadow: 'none'
        } : {
            width: 'auto',
            padding: '8px',
            gap: '6px',
            minWidth: '210px',
            background: 'rgba(20,20,24,.92)',
            border: '1px solid rgba(255,255,255,.25)',
            borderRadius: '8px',
            boxShadow: '0 4px 16px rgba(0,0,0,.5)'
        });
    }

    function toggleCollapsed(force, { persist = true } = {}) {
        if (!ui) return;
        ui.collapsed = typeof force === 'boolean' ? force : !ui.collapsed;
        applyChrome();
        if (persist) writeCollapsed(ui.collapsed);
        renderStatus();
        syncPosition();
    }

    function openPanel() {
        if (ui?.collapsed) toggleCollapsed(false);
    }

    function bindDrag(handle, onActivate) {
        let drag = null;
        const move = event => {
            if (!drag || event.pointerId !== drag.id) return;
            const dx = event.clientX - drag.x;
            const dy = event.clientY - drag.y;
            if (!drag.moved && Math.hypot(dx, dy) < 5) return;
            drag.moved = true;
            applyPosition(drag.left + dx, drag.top + dy);
        };
        const finish = event => {
            if (!drag || event.pointerId !== drag.id) return;
            const moved = drag.moved;
            drag = null;
            if (moved) {
                const rect = ui.panel.getBoundingClientRect();
                const next = applyPosition(rect.left, rect.top);
                writePosition(next.left, next.top);
                ui.suppressClick = true;
                const token = ui.suppressToken + 1;
                ui.suppressToken = token;
                setTimeout(() => {
                    if (ui?.suppressToken === token) ui.suppressClick = false;
                }, 0);
            }
            ui.interacting = false;
        };
        dragSessions.push({ move, finish });
        handle.addEventListener('pointerdown', event => {
            if (event.button !== 0) return;
            const rect = ui.panel.getBoundingClientRect();
            drag = {
                id: event.pointerId,
                x: event.clientX,
                y: event.clientY,
                left: rect.left,
                top: rect.top,
                moved: false
            };
            ui.interacting = true;
        });
        handle.addEventListener('click', event => {
            if (!ui.suppressClick) return;
            ui.suppressClick = false;
            event.preventDefault();
            event.stopPropagation();
        }, true);
        handle.addEventListener('click', () => {
            if (ui.suppressClick) return;
            onActivate?.();
        });
    }

    function createPanel() {
        if (ui && document.contains(ui.panel)) return;
        ui?.sizeObserver?.disconnect();
        document.getElementById(PANEL_ID)?.remove();
        dragSessions = [];
        ensureStyle();

        const panel = document.createElement('div');
        panel.id = PANEL_ID;
        Object.assign(panel.style, {
            position: 'fixed',
            zIndex: '999999',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'stretch',
            boxSizing: 'border-box',
            fontFamily: 'Roboto, Helvetica, Arial, sans-serif',
            color: 'white',
            userSelect: 'none'
        });

        const launcher = document.createElement('button');
        launcher.type = 'button';
        launcher.id = 'ddb-aio-exporter-launcher';
        launcher.title = 'Exporter';
        launcher.setAttribute('aria-label', 'Exporter');
        Object.assign(launcher.style, {
            position: 'relative',
            boxSizing: 'border-box',
            width: `${LAUNCHER_SIZE}px`,
            height: `${LAUNCHER_SIZE}px`,
            padding: '0',
            display: 'grid',
            placeItems: 'center',
            borderRadius: '10px',
            border: '1px solid rgba(255,255,255,.35)',
            background: 'rgba(20,20,24,.92)',
            color: 'white',
            boxShadow: '0 2px 10px rgba(0,0,0,.45)',
            cursor: 'grab',
            touchAction: 'none'
        });
        const glyph = document.createElement('span');
        glyph.style.display = 'grid';
        glyph.style.placeItems = 'center';
        glyph.style.pointerEvents = 'none';
        glyph.innerHTML = EXPORT_ICON;
        const badge = document.createElement('span');
        badge.className = 'ddb-aio-badge';
        badge.textContent = '!';
        badge.setAttribute('aria-hidden', 'true');
        Object.assign(badge.style, {
            display: 'none',
            position: 'absolute',
            top: '-4px',
            right: '-4px',
            width: '14px',
            height: '14px',
            borderRadius: '50%',
            background: '#c0392b',
            color: 'white',
            fontSize: '10px',
            fontWeight: 'bold',
            lineHeight: '14px',
            textAlign: 'center',
            boxShadow: '0 0 0 2px rgba(20,20,24,.92)'
        });
        launcher.append(glyph, badge);

        const sheet = document.createElement('div');
        Object.assign(sheet.style, {
            display: 'none',
            flexDirection: 'column',
            gap: '6px'
        });

        const header = document.createElement('div');
        Object.assign(header.style, {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            fontSize: '12px',
            fontWeight: 'bold',
            letterSpacing: '.05em',
            cursor: 'grab',
            touchAction: 'none'
        });
        const titleWrap = document.createElement('span');
        const title = document.createElement('span');
        title.textContent = 'DDB Exporter';
        const version = document.createElement('span');
        version.textContent = ` v${SCRIPT_VERSION}`;
        version.style.opacity = '.7';
        version.style.fontWeight = '600';
        titleWrap.append(title, version);
        const toggleButton = document.createElement('button');
        toggleButton.type = 'button';
        toggleButton.textContent = '–';
        toggleButton.setAttribute('aria-label', 'Collapse exporter');
        Object.assign(toggleButton.style, {
            background: 'transparent',
            color: 'white',
            border: '1px solid rgba(255,255,255,.4)',
            borderRadius: '4px',
            width: '22px',
            height: '22px',
            lineHeight: '18px',
            cursor: 'pointer',
            padding: '0',
            flex: 'none'
        });
        toggleButton.addEventListener('click', () => toggleCollapsed(true));
        const helpButton = toggleButton.cloneNode(false);
        helpButton.textContent = '?';
        helpButton.title = 'How to use';
        helpButton.setAttribute('aria-label', 'How to use');
        helpButton.addEventListener('click', () => toggleHelp());
        const headerButtons = document.createElement('span');
        Object.assign(headerButtons.style, { display: 'flex', gap: '4px' });
        headerButtons.append(helpButton, toggleButton);
        header.append(titleWrap, headerButtons);

        const helpBox = buildHelpBox();
        const resetButton = makeResetButton();

        const errorNote = document.createElement('div');
        errorNote.setAttribute('role', 'alert');
        Object.assign(errorNote.style, {
            display: 'none',
            maxWidth: '260px',
            fontSize: '12px',
            lineHeight: '1.4',
            padding: '6px 8px',
            borderRadius: '6px',
            background: 'rgba(180,40,40,.4)',
            overflowWrap: 'anywhere'
        });

        const emptyNote = document.createElement('div');
        emptyNote.textContent = 'Open a character sheet to export (click ? for steps).';
        Object.assign(emptyNote.style, {
            display: 'none',
            maxWidth: '220px',
            fontSize: '11px',
            opacity: '.75',
            lineHeight: '1.4'
        });

        const body = document.createElement('div');
        Object.assign(body.style, {
            display: 'flex',
            flexDirection: 'column',
            gap: '10px'
        });
        body.append(helpBox, resetButton, errorNote, emptyNote);

        const sections = new Map();
        for (const module of MODULES) {
            const section = document.createElement('div');
            Object.assign(section.style, {
                display: 'none',
                flexDirection: 'column',
                gap: '6px'
            });
            const label = document.createElement('div');
            label.textContent = module.title.toUpperCase();
            Object.assign(label.style, {
                fontSize: '10px',
                opacity: '.7',
                letterSpacing: '.08em'
            });
            section.appendChild(label);

            const buttons = new Map();
            for (const action of module.actions) {
                const button = makeButton(action.label, action.color);
                button.addEventListener('click', () => {
                    runJob(module, action);
                });
                buttons.set(action.key, button);
                section.appendChild(button);
            }
            body.appendChild(section);
            sections.set(module.id, { el: section, buttons, visible: false });
        }

        const abortButton = makeButton('ABORT', '#444');
        abortButton.style.display = 'none';
        abortButton.addEventListener('click', () => {
            state.aborted = true;
            abortButton.textContent = 'Aborting...';
        });
        body.appendChild(abortButton);

        sheet.append(header, body);
        panel.append(launcher, sheet);
        document.body.appendChild(panel);

        ui = {
            panel, body, sheet, launcher, glyph, badge, errorNote,
            toggleButton, abortButton, sections,
            helpButton, helpBox, resetButton, emptyNote,
            collapsed: readCollapsed(),
            helpOpen: false,
            interacting: false,
            suppressClick: false,
            suppressToken: 0
        };
        bindDrag(launcher, openPanel);
        bindDrag(header);
        applyChrome();
        syncPosition();
        watchPanelSize();
        renderStatus();
        if (state.busy && state.job) {
            setBusyUi(true, state.job.moduleId, state.job.key);
        }
    }

    function refreshPanel() {
        if (!document.body) return;
        createPanel();
        let anyVisible = false;
        for (const module of MODULES) {
            const section = ui.sections.get(module.id);
            let available = false;
            try {
                available = module.isAvailable();
            } catch (error) {
                console.warn(`DDB Exporter: availability check failed for ${module.title}`, error);
            }
            // Keep the running section on screen even if its view flickers.
            if (state.job?.moduleId === module.id) available = true;

            if (available && !section.visible && !state.busy) {
                resetSectionLabels(module);
            }
            section.visible = available;
            section.el.style.display = available ? 'flex' : 'none';
            for (const [key, button] of section.buttons) {
                const show = !module.isActionAvailable || module.isActionAvailable(key);
                button.style.display = available && show ? '' : 'none';
            }
            if (available) anyVisible = true;
        }
        // The launcher stays on screen so the panel can be opened from any view.
        ui.panel.style.display = 'flex';
        ui.emptyNote.style.display = anyVisible ? 'none' : 'block';
        syncPosition();
    }

    let observerTimer = null;
    const observer = new MutationObserver(mutations => {
        // Label updates stay inside the panel. Size changes reposition it separately.
        if (ui && mutations.every(m => ui.panel.contains(m.target))) return;
        for (const module of MODULES) module.onMutation?.();
        clearTimeout(observerTimer);
        observerTimer = setTimeout(refreshPanel, 250);
    });

    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', onResize);
    window.addEventListener('pointermove', event => {
        for (const session of dragSessions) session.move(event);
    });
    window.addEventListener('pointerup', event => {
        for (const session of dragSessions) session.finish(event);
    });
    window.addEventListener('pointercancel', event => {
        for (const session of dragSessions) session.finish(event);
    });
    refreshPanel();
    console.log(`DDB All-in-One Exporter v${SCRIPT_VERSION} ready.`);
})();
