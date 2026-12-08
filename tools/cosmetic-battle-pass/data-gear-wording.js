// D&D Cosmetic Battle Pass – how each material shows up on each kind of gear, and how much each tier adds.
// Used to write the image prompt one item at a time, so a Silk cloak and Silk gloves read differently.

(function (global) {
    'use strict';

    /** Built-in gear types and the kind of gear each one is. */
    const GEAR_CATEGORY = {
        Breastplate: 'armor',
        Helm: 'armor',
        Gloves: 'armor',
        Boots: 'armor',
        Pants: 'clothing',
        Cloak: 'clothing',
        Belt: 'accent',
        Shield: 'shield',
        Mace: 'weapon',
        Accent: 'accent'
    };

    /** Custom gear (added in the Catalog) is sorted by words in its name; anything else counts as an accent. */
    const CATEGORY_KEYWORDS = [
        ['shield', /shield|buckler/i],
        ['weapon', /sword|blade|axe|mace|hammer|staff|stave|spear|bow|dagger|wand|club|flail|whip|scythe|sickle|rod|halberd|glaive|pike|morningstar/i],
        ['clothing', /cape|cloak|hood|robe|tabard|sash|scarf|shirt|tunic|coat|mantle|skirt|dress|vest|pants|trousers/i],
        ['armor', /armou?r|plate|mail|helm|helmet|gauntlet|glove|boot|greave|bracer|pauldron|vambrace|cuirass|hauberk/i]
    ];

    function getGearCategory(gearType) {
        const name = String(gearType || '').trim();
        if (GEAR_CATEGORY[name]) return GEAR_CATEGORY[name];
        for (const [category, re] of CATEGORY_KEYWORDS) {
            if (re.test(name)) return category;
        }
        return 'accent';
    }

    /** What each material looks like on each kind of gear. */
    const MATERIAL_WORDING = {
        Cotton: {
            armor: 'quilted cotton padding showing beneath the pieces, stitched cotton edging',
            clothing: 'plain-woven cotton with soft folds and simple hand-stitched hems',
            weapon: 'cotton cloth wrapped tight around the grip, a short cotton tassel',
            shield: 'cotton canvas facing stretched over the boards, a stitched rim cover',
            accent: 'small cotton cord ties and embroidered cotton patches'
        },
        Wool: {
            armor: 'thick felted wool lining showing at the edges, a wool-padded collar',
            clothing: 'heavy woven wool with a warm nap and blanket-stitched edges',
            weapon: 'felted wool grip wrapping and a braided wool lanyard',
            shield: 'felted wool backing and a wool-padded arm strap',
            accent: 'knitted wool bands and woollen tassels'
        },
        Lace: {
            armor: 'fine lace overlays along the edges, a lace-trimmed collar',
            clothing: 'delicate lace panels and scalloped lace hems',
            weapon: 'a lace ribbon wound around the haft, a lace favor tied below the head',
            shield: 'lace-pattern filigree painted across the face, a lace-edged rim',
            accent: 'lace cuffs and a lace-trimmed sash'
        },
        Leather: {
            armor: 'boiled leather plates with tooled patterns and hand-stitched seams',
            clothing: 'supple leather panels, laced leather seams and leather piping',
            weapon: 'a tight cross-stitched leather grip wrap and a leather-bound haft',
            shield: 'leather-faced boards with a riveted leather rim',
            accent: 'tooled leather straps, buckles and pouches'
        },
        Silk: {
            armor: 'silk-lined pieces with a silk sash tied across them',
            clothing: 'flowing silk with a soft sheen and embroidered silk borders',
            weapon: 'a silk-wrapped grip and a silk streamer below the head',
            shield: 'lustrous silk banner cloth stretched across the face',
            accent: 'silk ribbons and a shimmering silk-edged tabard'
        },
        Wood: {
            armor: 'carved wooden plates and wooden toggles with polished grain',
            clothing: 'carved wooden toggles and clasps fastening the fabric',
            weapon: 'a polished hardwood haft with visible grain and carved bands',
            shield: 'a planked hardwood face with a carved border and oiled grain',
            accent: 'carved wooden beads, buckles and a wooden pendant'
        },
        Pottery: {
            armor: 'glazed ceramic plaques set into the pieces, kiln-fired trim',
            clothing: 'glazed ceramic buttons and fired-clay bead trim',
            weapon: 'a glazed ceramic pommel and fired-clay inlays on the head',
            shield: 'painted glazed tiles set into the face like a mosaic',
            accent: 'glazed ceramic beads and a fired-clay medallion'
        },
        Tin: {
            armor: 'bright tin plating with punched-tin patterns and tin rivets',
            clothing: 'punched-tin studs and tin buckles along the seams',
            weapon: 'a tin-banded haft and a tin-capped head',
            shield: 'a tin-sheathed face with punched decoration and a tin rim',
            accent: 'tin studs, tin buckles and a stamped tin badge'
        },
        Bronze: {
            armor: 'warm bronze plates with engraved bronze edging and studs',
            clothing: 'bronze clasps, brooches and bronze-thread borders',
            weapon: 'a cast bronze head and bronze ferrule with a warm metallic gleam',
            shield: 'a bronze boss and rim, aged patina in the grooves',
            accent: 'a bronze brooch, bronze studs and buckle'
        },
        Iron: {
            armor: 'dark forged iron plates with heavy iron banding and rivets',
            clothing: 'iron rings and iron clasps set into heavy fabric',
            weapon: 'a forged iron head with hammer marks and an iron-banded haft',
            shield: 'an iron-banded face with a heavy iron boss',
            accent: 'blackened iron rings, chain and buckle'
        },
        Steel: {
            armor: 'polished steel plates with crisp bevelled edges and steel rivets',
            clothing: 'fine steel mail glimpsed at the hems, steel clasps',
            weapon: 'a polished steel head with sharp, clean lines',
            shield: 'a polished steel face with a bevelled steel rim',
            accent: 'polished steel buckles and fine steel chain'
        },
        Porcelain: {
            armor: 'white porcelain inlays with fine painted detail set into the plates',
            clothing: 'porcelain buttons and painted porcelain clasp plates',
            weapon: 'painted porcelain inlays along the haft and head',
            shield: 'a porcelain-white face with fine painted motifs',
            accent: 'a painted porcelain medallion and porcelain beads'
        },
        Crystal: {
            armor: 'clear crystal shards set into the plates, glowing softly',
            clothing: 'crystal beads sewn into the fabric, catching the light',
            weapon: 'a glowing crystal set in the head and crystal studs on the grip',
            shield: 'a glowing crystal focus at the center with crystal shards around the rim',
            accent: 'a softly glowing crystal pendant and crystal studs'
        },
        Silver: {
            armor: 'silver-chased plates with engraved silver filigree',
            clothing: 'silver-thread embroidery and silver clasps',
            weapon: 'a silver-inlaid head and a silver-wire grip',
            shield: 'silver filigree across the face with a polished silver rim',
            accent: 'a silver chain, silver brooch and fine silver rings'
        },
        Pearl: {
            armor: 'iridescent mother-of-pearl inlays and pearl-studded edges',
            clothing: 'rows of pearls sewn along the hems with a pearlescent sheen',
            weapon: 'a mother-of-pearl inlaid grip and a pearl set in the pommel',
            shield: 'a mother-of-pearl inlay pattern shimmering across the face',
            accent: 'strings of pearls and a pearl-set clasp'
        },
        Coral: {
            armor: 'carved red coral inlays in flowing organic patterns',
            clothing: 'coral bead trim and carved coral toggles in sea-touched hues',
            weapon: 'a carved coral grip and branching coral details on the head',
            shield: 'branching coral carvings spreading across the face',
            accent: 'carved coral beads and a branching coral pendant'
        },
        Ruby: {
            armor: 'rubies set along the plates with fiery red veins running through the metal',
            clothing: 'ruby-studded clasps and deep red embroidery',
            weapon: 'a large ruby set in the head with glinting red veins',
            shield: 'a central ruby with ruby-red veining spreading across the face',
            accent: 'ruby rings and a ruby brooch with fiery glints'
        },
        Sapphire: {
            armor: 'sapphires set along the plates with deep blue veins glowing in the metal',
            clothing: 'sapphire-studded clasps and deep blue embroidery',
            weapon: 'a large sapphire set in the head with a cool blue glow',
            shield: 'a central sapphire with blue veining spreading across the face',
            accent: 'sapphire rings and a sapphire brooch with cool blue glints'
        },
        Gold: {
            armor: 'gold-plated pieces with rich gold embellishment and full gold trim',
            clothing: 'gold-thread brocade and heavy gold clasps',
            weapon: 'a gold-plated head and gold-wrapped grip with royal brilliance',
            shield: 'a gold-plated face with an ornate gold rim and boss',
            accent: 'a gold chain, gold brooch and gold buckles'
        },
        Diamond: {
            armor: 'diamond-studded plates with brilliant facets catching the light',
            clothing: 'diamond-set clasps and glittering diamond-thread trim',
            weapon: 'a brilliant diamond-set head with radiant facets',
            shield: 'a diamond-encrusted face with a radiant, brilliant rim',
            accent: 'diamond-set rings and pendant with dazzling brilliance'
        }
    };

    /** How far each tier goes. [motif] is replaced with the character's motif. */
    const TIER_WORDING = {
        0: 'kept simple and understated, just a first touch of the material',
        1: 'a clear upgrade, with more visible trim and texture',
        2: 'layered, ornate embellishment, with the [motif] worked in as an emblem',
        3: 'a fully realized signature piece of relic quality, with a prominent [motif] tying it to the rest of the set'
    };

    function getMaterialWording(material, gearType) {
        const byCategory = MATERIAL_WORDING[material] || MATERIAL_WORDING.Leather;
        return byCategory[getGearCategory(gearType)] || byCategory.accent;
    }

    function getTierWording(tierIndex, motif) {
        const text = TIER_WORDING[tierIndex] != null ? TIER_WORDING[tierIndex] : TIER_WORDING[0];
        return text.replace(/\[motif\]/g, motif || 'personal emblem');
    }

    global.BattlePassWording = { GEAR_CATEGORY, MATERIAL_WORDING, TIER_WORDING, getGearCategory, getMaterialWording, getTierWording };
})(typeof window !== 'undefined' ? window : this);
