// Receipt printing for thermal printers.
// Clones the rendered #stat-block (so every section, tag and formula is already resolved), strips the
// interactive parts, and lays it out in an iframe. That iframe is the preview, and it is also what
// prints, so no application UI can reach the paper. The browser's print dialog picks the printer.
var StatblockReceipt = {
    STORAGE_KEY: "statblock-receipt-settings-v1",
    MM_PER_INCH: 25.4,
    // Exact length only: room at the end of the page so print rounding can never push a line onto a second, separately cut page.
    TAIL_MM: 3,
    MAX_HP_BOXES: 60,
    PORTRAIT_MAX_MM: 50,

    // page = the page width the printer driver expects; margin = unprintable or empty edge on each side.
    // Star drivers define their forms by printable width (72 mm); others use the full roll width.
    PAPERS: {
        "80-72": { label: "80 mm roll, 72 mm page (Star)", page: 72, margin: 1 },
        "80-80": { label: "80 mm roll, 80 mm page", page: 80, margin: 4.5 },
        "58-48": { label: "58 mm roll, 48 mm page", page: 48, margin: 0.5 },
        "58-58": { label: "58 mm roll, 58 mm page", page: 58, margin: 5.5 }
    },

    DEFAULTS: {
        paper: "80-72",
        page: 72,
        margin: 1,
        length: "printer",
        dpi: 203,
        text: "normal",
        hpBoxes: true,
        hpPerBox: 0
    },

    settings: null,
    portraits: {},      // chosen images by monster name, for this visit only
    renderToken: 0,
    frameReady: null,

    // ---- Pure helpers ----

    clampNumber: function (value, min, max, fallback) {
        var n = parseFloat(value);
        return isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    },

    normalizeSettings: function (raw) {
        var s = Object.assign({}, this.DEFAULTS, raw && typeof raw === "object" ? raw : {});
        if (s.paper !== "custom" && !Object.prototype.hasOwnProperty.call(this.PAPERS, s.paper)) s.paper = this.DEFAULTS.paper;
        if (s.paper !== "custom") {
            s.page = this.PAPERS[s.paper].page;
            s.margin = this.PAPERS[s.paper].margin;
        }
        s.page = this.clampNumber(s.page, 40, 120, this.DEFAULTS.page);
        s.margin = this.clampNumber(s.margin, 0, 10, this.DEFAULTS.margin);
        s.dpi = this.clampNumber(s.dpi, 150, 600, this.DEFAULTS.dpi);
        if (s.length !== "exact") s.length = this.DEFAULTS.length;
        if (["small", "normal", "large"].indexOf(s.text) < 0) s.text = this.DEFAULTS.text;
        s.hpBoxes = s.hpBoxes !== false;
        s.hpPerBox = Math.round(this.clampNumber(s.hpPerBox, 0, 1000, 0));
        return s;
    },

    parseHp: function (text) {
        var match = String(text || "").match(/\d[\d,]*/);
        return match ? parseInt(match[0].replace(/,/g, ""), 10) : 0;
    },

    // perBox 0 picks the smallest round step that keeps the grid short.
    planHpBoxes: function (max, perBox) {
        if (!(max > 0)) return null;
        var step = perBox > 0 ? perBox : 0;
        if (!step) {
            var steps = [1, 5, 10, 20, 50, 100];
            for (var i = 0; i < steps.length && !step; i++) {
                if (Math.ceil(max / steps[i]) <= this.MAX_HP_BOXES) step = steps[i];
            }
            if (!step) step = Math.ceil(max / this.MAX_HP_BOXES);
        }
        // A typo such as 1 HP per box on a huge creature should not print metres of boxes.
        step = Math.max(step, Math.ceil(max / 500));
        var count = Math.ceil(max / step);
        return { max: max, step: step, count: count, last: max - step * (count - 1), bloodied: Math.floor(max / 2) };
    },

    // "printer": use the driver's own receipt form. Its page is metres long, and the driver cuts after the
    // last printed row. A shorter CSS page must not be used there: Chrome centres it on the long form, and
    // the printer then feeds all the blank paper above it.
    // "exact": a page as long as the content, for PDFs and drivers that accept custom lengths.
    pageCss: function (length, pageMm, heightMm) {
        return "@page { size: " + (length === "exact" ? pageMm + "mm " + heightMm + "mm" : "auto") + "; margin: 0; }";
    },

    // Floyd-Steinberg dither to pure black and white, in place, on RGBA pixels.
    ditherPixels: function (pixels, width, height) {
        var gray = new Float32Array(width * height);
        for (var i = 0; i < gray.length; i++) {
            var p = i * 4;
            var value = (0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2]) / 255;
            gray[i] = Math.pow(value, 0.75) * 255; // lighten: heated dots spread and print dark
        }
        for (var y = 0; y < height; y++) {
            for (var x = 0; x < width; x++) {
                var at = y * width + x;
                var out = gray[at] < 128 ? 0 : 255;
                var error = gray[at] - out;
                if (x + 1 < width) gray[at + 1] += error * 7 / 16;
                if (y + 1 < height) {
                    if (x > 0) gray[at + width - 1] += error * 3 / 16;
                    gray[at + width] += error * 5 / 16;
                    if (x + 1 < width) gray[at + width + 1] += error / 16;
                }
                var q = at * 4;
                pixels[q] = pixels[q + 1] = pixels[q + 2] = out;
                pixels[q + 3] = 255;
            }
        }
        return pixels;
    },

    // ---- Receipt content ----

    makeEl: function (doc, tag, className, text) {
        var el = doc.createElement(tag);
        if (className) el.className = className;
        if (text != null) el.textContent = text;
        return el;
    },

    // Turn a copy of the on-screen stat block into static, receipt-ready markup.
    buildStatblock: function (source, doc) {
        var self = this;
        var block = doc.importNode(source, true);
        block.className = "statblock";
        block.removeAttribute("id");

        block.querySelectorAll(".orange-border").forEach(function (el) { el.remove(); });
        block.querySelectorAll("svg.tapered-rule").forEach(function (el) {
            el.replaceWith(self.makeEl(doc, "div", "rule"));
        });

        // Dice "total" buttons are a click target only; the other dice and spell buttons wrap real text.
        block.querySelectorAll(".dice-roll[data-roll='total']").forEach(function (el) {
            var before = el.previousSibling;
            if (before && before.nodeType === 3) before.nodeValue = before.nodeValue.replace(/\s$/, "");
            el.remove();
        });
        block.querySelectorAll(".spell-slot-tracker").forEach(function (el) {
            var slots = self.makeEl(doc, "span", "slots");
            var max = parseInt(el.getAttribute("data-max"), 10) || 0;
            for (var i = 0; i < max; i++) slots.appendChild(self.makeEl(doc, "span", "box"));
            el.replaceWith(slots);
        });
        block.querySelectorAll("button").forEach(function (el) {
            el.replaceWith(doc.createTextNode(el.textContent));
        });
        block.normalize();

        // Scores read "18 (+4)"; stack them so six columns fit a narrow roll.
        block.querySelectorAll(".scores p").forEach(function (el) {
            var match = el.textContent.trim().match(/^(\S+)\s+(\(.*\))$/);
            if (!match) return;
            el.textContent = "";
            el.appendChild(self.makeEl(doc, "span", "score", match[1]));
            el.appendChild(self.makeEl(doc, "span", "mod", match[2]));
        });

        var cr = block.querySelector("#challenge-rating-line");
        if (cr && cr.style.display === "none") cr.remove();

        // One column: the screen's left/right split means nothing here.
        var left = block.querySelector("#traits-list-left");
        var right = block.querySelector("#traits-list-right");
        if (left && right) {
            while (right.firstChild) left.appendChild(right.firstChild);
            var rightSection = right.closest(".section-right");
            if (rightSection) rightSection.remove();
        }

        block.querySelectorAll("[style], [id], [title]").forEach(function (el) {
            el.removeAttribute("style");
            el.removeAttribute("title");
            el.removeAttribute("id");
        });
        return block;
    },

    buildHpTracker: function (doc, hpText, perBox) {
        var plan = this.planHpBoxes(this.parseHp(hpText), perBox);
        if (!plan) return null;
        var wrap = this.makeEl(doc, "div", "hp-track");
        var head = this.makeEl(doc, "div", "hp-track-head");
        head.appendChild(this.makeEl(doc, "b", "", "HP " + plan.max));
        if (plan.bloodied > 0) head.appendChild(this.makeEl(doc, "span", "", "Bloodied " + plan.bloodied));
        wrap.appendChild(head);

        var grid = this.makeEl(doc, "div", "hp-track-grid");
        for (var i = 0; i < plan.count; i += 5) {
            var group = this.makeEl(doc, "span", "hp-group");
            for (var j = i; j < Math.min(i + 5, plan.count); j++) group.appendChild(this.makeEl(doc, "span", "box"));
            grid.appendChild(group);
        }
        wrap.appendChild(grid);

        var note = "Each box = " + plan.step + " HP" + (plan.last !== plan.step ? ", last box = " + plan.last : "");
        wrap.appendChild(this.makeEl(doc, "div", "hp-track-note", note));
        return wrap;
    },

    // Dither at the printer's own resolution so each image pixel lands on one printed dot.
    buildPortrait: function (doc, image, settings) {
        var perMm = settings.dpi / this.MM_PER_INCH;
        var maxWidth = Math.floor((settings.page - settings.margin * 2) * perMm);
        var maxHeight = Math.floor(this.PORTRAIT_MAX_MM * perMm);
        var scale = Math.min(maxWidth / image.naturalWidth, maxHeight / image.naturalHeight);
        var canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        var ctx = canvas.getContext("2d");
        ctx.fillStyle = "#fff"; // transparent areas print as bare paper
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        var pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
        this.ditherPixels(pixels.data, canvas.width, canvas.height);
        ctx.putImageData(pixels, 0, 0);

        var img = this.makeEl(doc, "img", "portrait");
        img.alt = "";
        img.src = canvas.toDataURL("image/png");
        img.style.width = (canvas.width / perMm) + "mm";
        img.style.height = (canvas.height / perMm) + "mm";
        return img;
    },

    // ---- Dialog ----

    el: function (id) { return document.getElementById("receipt-" + id); },

    monsterName: function () {
        return (typeof mon !== "undefined" && mon && mon.name ? String(mon.name) : "").trim() || "Statblock";
    },

    loadSettings: function () {
        var saved = null;
        try { saved = JSON.parse(localStorage.getItem(this.STORAGE_KEY)); } catch (e) { /* use defaults */ }
        this.settings = this.normalizeSettings(saved);
    },

    saveSettings: function () {
        try { localStorage.setItem(this.STORAGE_KEY, JSON.stringify(this.settings)); } catch (e) { /* not remembered */ }
    },

    settingsToForm: function () {
        var s = this.settings;
        this.el("paper").value = s.paper;
        this.el("page-width").value = s.page;
        this.el("margin").value = s.margin;
        this.el("page-length").value = s.length;
        this.el("length-hint").hidden = s.length === "exact";
        this.el("dpi").value = String(s.dpi);
        this.el("text").value = s.text;
        this.el("hp").checked = s.hpBoxes;
        this.el("hp-per-box").value = s.hpPerBox || "";
        this.el("custom").hidden = s.paper !== "custom";
        this.el("hp-per-box").disabled = !s.hpBoxes;
    },

    formToSettings: function () {
        this.settings = this.normalizeSettings({
            paper: this.el("paper").value,
            page: this.el("page-width").value,
            margin: this.el("margin").value,
            length: this.el("page-length").value,
            dpi: this.el("dpi").value,
            text: this.el("text").value,
            hpBoxes: this.el("hp").checked,
            hpPerBox: this.el("hp-per-box").value
        });
    },

    ensureFrame: function () {
        var frame = this.el("frame");
        if (!this.frameReady) {
            this.frameReady = new Promise(function (resolve) {
                frame.addEventListener("load", function () { resolve(frame.contentDocument); }, { once: true });
                // srcdoc inherits this page's base URL, so the relative stylesheet works from every entry page.
                frame.srcdoc = "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>Statblock</title>" +
                    "<link rel=\"stylesheet\" href=\"css/statblock-receipt.css\"><style id=\"page-size\"></style></head><body></body></html>";
            });
        }
        return this.frameReady;
    },

    showError: function (text) {
        this.el("error").textContent = text || "";
        this.el("error").hidden = !text;
    },

    render: async function () {
        var token = ++this.renderToken;
        var settings = this.settings;
        var printButton = this.el("print");
        printButton.disabled = true;

        var doc = await this.ensureFrame();
        if (token !== this.renderToken) return;

        var portrait = this.portraits[this.monsterName()];
        this.el("portrait-remove").hidden = !portrait;
        this.el("portrait-name").textContent = portrait ? portrait.fileName : "None";

        var source = document.getElementById("stat-block");
        var receipt = this.makeEl(doc, "main", "receipt text-" + settings.text);
        var block = this.buildStatblock(source, doc);
        receipt.appendChild(block);
        if (portrait) {
            var img = this.buildPortrait(doc, portrait.image, settings);
            await img.decode();
            if (token !== this.renderToken) return;
            receipt.insertBefore(img, block);
        }
        if (settings.hpBoxes) {
            var tracker = this.buildHpTracker(doc, document.getElementById("hit-points").textContent, settings.hpPerBox);
            var topStats = block.querySelector(".top-stats");
            if (tracker && topStats) topStats.parentNode.insertBefore(tracker, topStats);
        }

        doc.title = this.monsterName();
        doc.documentElement.style.setProperty("--page-width", settings.page + "mm");
        doc.documentElement.style.setProperty("--side-margin", settings.margin + "mm");
        doc.body.replaceChildren(receipt);

        var pxPerMm = 96 / this.MM_PER_INCH;
        var heightMm = Math.ceil(receipt.getBoundingClientRect().height / pxPerMm) + this.TAIL_MM;
        doc.getElementById("page-size").textContent = this.pageCss(settings.length, settings.page, heightMm);

        var frame = this.el("frame");
        frame.style.width = settings.page + "mm";
        frame.style.height = heightMm + "mm";
        this.el("length").textContent = settings.page + " × " + heightMm + " mm";
        printButton.disabled = false;
    },

    refresh: function () {
        var self = this;
        this.showError("");
        this.render().catch(function (e) {
            console.error("Receipt preview:", e);
            self.showError("Could not build the receipt preview: " + (e.message || e));
        });
    },

    choosePortrait: function (file) {
        var self = this;
        if (!file) return;
        var name = this.monsterName();
        var url = URL.createObjectURL(file);
        var image = new Image();
        image.onload = function () {
            URL.revokeObjectURL(url);
            if (!image.naturalWidth || !image.naturalHeight) {
                self.showError("That image has no size, so it cannot be printed.");
                return;
            }
            self.portraits[name] = { image: image, fileName: file.name };
            self.refresh();
        };
        image.onerror = function () {
            URL.revokeObjectURL(url);
            self.showError("Could not read that file as an image.");
        };
        image.src = url;
    },

    open: function () {
        $("#receipt-modal").modal("show");
    },

    print: function () {
        var view = this.el("frame").contentWindow;
        view.focus();
        view.print();
    },

    init: function () {
        var self = this;
        var modal = document.getElementById("receipt-modal");
        if (!modal) return;
        var paper = this.el("paper");
        Object.keys(this.PAPERS).forEach(function (key) {
            paper.appendChild(new Option(self.PAPERS[key].label, key));
        });
        paper.appendChild(new Option("Custom…", "custom"));

        this.loadSettings();
        this.settingsToForm();

        this.el("form").addEventListener("submit", function (e) { e.preventDefault(); });
        this.el("form").addEventListener("change", function (e) {
            if (e.target.type === "file") return;
            self.formToSettings();
            self.settingsToForm();
            self.saveSettings();
            self.refresh();
        });
        this.el("portrait-file").addEventListener("change", function () {
            self.choosePortrait(this.files[0]);
            this.value = "";
        });
        this.el("portrait-choose").addEventListener("click", function () { self.el("portrait-file").click(); });
        this.el("portrait-remove").addEventListener("click", function () {
            delete self.portraits[self.monsterName()];
            self.refresh();
        });
        this.el("print").addEventListener("click", function () { self.print(); });
        // Until the new preview is ready, the iframe still holds the previous monster.
        $(modal).on("show.bs.modal", function () { self.el("print").disabled = true; });
        // The iframe has no layout to measure until the dialog is visible.
        $(modal).on("shown.bs.modal", function () { self.refresh(); });
    }
};

if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", function () { StatblockReceipt.init(); });
    } else {
        StatblockReceipt.init();
    }
}

if (typeof module !== "undefined" && module.exports) module.exports = StatblockReceipt;
