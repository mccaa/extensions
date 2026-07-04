/**
 * STEP 1 — Walk before we run  (navigation only)
 *
 * Google Docs uses CANVAS rendering + VIRTUAL scrolling:
 *   - Only ~3 page tiles exist in the DOM at once (they recycle on scroll)
 *   - So we CANNOT count DOM pages to get the total
 *   - We must find the real scrollable element and move by one page-height at a time
 *
 * This step: find the scroller, measure one page's height, Prev/Next by one page.
 * No overlays, no chrome hiding, no scroll listeners, no Docs-internal hacks.
 */
(() => {
  "use strict";

  let active = false;
  let scroller = null;
  let stride = 0;      // page height + gap between pages
  let pageHeight = 0;
  let firstOffset = 0; // residual top padding (mod stride) so snapping aligns to real page tops

  // --- find rendered page tiles (however few) ---

  function renderedTiles() {
    const els = [
      ...document.querySelectorAll(".kix-page-paginated"),
      ...document.querySelectorAll(".kix-page"),
    ].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 100 && r.height > 100;
    });
    const unique = els.filter(
      (el, i, arr) => !arr.some((o, j) => j !== i && o.contains(el))
    );
    return unique.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  }

  // --- find the element that ACTUALLY scrolls the document ---

  function isScrollable(el) {
    if (!el || el.scrollHeight <= el.clientHeight + 50) return false;
    const before = el.scrollTop;
    el.scrollTop = before + 12;
    const moved = Math.abs(el.scrollTop - before) > 1;
    el.scrollTop = before;
    return moved;
  }

  function findScroller() {
    const candidates = new Set();
    [
      ".kix-appview-editor",
      ".kix-appview-editor-container",
      ".kix-rotatingtilemanager",
      ".kix-rotatingtilemanager-content",
      "#docs-editor-container",
      "#kix-appview",
    ].forEach((sel) => document.querySelectorAll(sel).forEach((el) => candidates.add(el)));

    // Also walk up from a rendered tile, adding every ancestor as a candidate.
    const tile = renderedTiles()[0];
    let node = tile?.parentElement;
    while (node && node !== document.body) {
      candidates.add(node);
      node = node.parentElement;
    }
    if (document.scrollingElement) candidates.add(document.scrollingElement);

    // Pick the scrollable candidate with the greatest scrollHeight (= full document).
    let best = null;
    for (const el of candidates) {
      if (!isScrollable(el)) continue;
      if (!best || el.scrollHeight > best.scrollHeight) best = el;
    }
    return best;
  }

  function topInScroller(el) {
    const er = el.getBoundingClientRect();
    const sr = scroller.getBoundingClientRect();
    return er.top - sr.top + scroller.scrollTop;
  }

  function measure() {
    const tiles = renderedTiles();
    if (!tiles.length) return false;

    scroller = findScroller();
    if (!scroller) return false;

    pageHeight = tiles[0].getBoundingClientRect().height;
    let gap = 20;
    if (tiles.length > 1) {
      gap = Math.max(
        8,
        tiles[1].getBoundingClientRect().top - tiles[0].getBoundingClientRect().bottom
      );
    }
    stride = pageHeight + gap;

    // Residual offset so snapping to i*stride lands on real page tops.
    const t0 = topInScroller(tiles[0]);
    firstOffset = ((t0 % stride) + stride) % stride;

    return true;
  }

  // --- navigation: relative jumps, self-correcting via snap ---

  function currentIndex() {
    return Math.max(0, Math.round((scroller.scrollTop - firstOffset) / stride));
  }

  function totalPages() {
    return Math.max(1, Math.round((scroller.scrollHeight - firstOffset) / stride));
  }

  function goTo(i) {
    const total = totalPages();
    const idx = Math.min(Math.max(i, 0), total - 1);

    // Center the page if it fits; otherwise align near the top (zoomed-in case).
    const slack = scroller.clientHeight - pageHeight;
    const alignAdjust = slack > 0 ? slack / 2 : -24;
    const target = firstOffset + idx * stride - alignAdjust;

    const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    scroller.scrollTop = Math.min(max, Math.max(0, target));
    positionZones();
    console.log("[ebook step1] ->", idx + 1, "/", total, "scrollTop", Math.round(scroller.scrollTop));
  }

  // Re-measure before each move so the current Docs/browser zoom is respected.
  function next() { if (measure()) goTo(currentIndex() + 1); }
  function prev() { if (measure()) goTo(currentIndex() - 1); }

  function recenter() {
    if (active && measure()) goTo(currentIndex());
  }

  // --- immersion (both safe methods) ---
  //  1. Browser Fullscreen API  (hides Chrome tabs + address bar)
  //  2. Docs' own View -> Full screen  (Docs hides/restores its own toolbars)

  let immersive = false;

  function browserEnterFS() {
    document.documentElement.requestFullscreen?.().catch((e) =>
      console.warn("[ebook] fullscreen blocked:", e)
    );
  }
  function browserExitFS() {
    if (document.fullscreenElement) document.exitFullscreen?.();
  }

  function sendEsc() {
    const ev = { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true };
    document.dispatchEvent(new KeyboardEvent("keydown", ev));
    document.dispatchEvent(new KeyboardEvent("keyup", ev));
  }

  // Click a top menu, then a menu item by visible text.
  function clickDocsMenuItem(menuText, itemText) {
    const menuBtn = Array.from(
      document.querySelectorAll("#docs-menubar .menu-button, #docs-menubar [role='menuitem']")
    ).find((b) => b.textContent.trim() === menuText);
    if (!menuBtn) return false;

    ["mousedown", "mouseup"].forEach((t) =>
      menuBtn.dispatchEvent(new MouseEvent(t, { bubbles: true }))
    );

    setTimeout(() => {
      const item = Array.from(
        document.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"]')
      ).find((i) => i.textContent.trim().toLowerCase().startsWith(itemText.toLowerCase()));
      if (item) {
        ["mousedown", "mouseup"].forEach((t) =>
          item.dispatchEvent(new MouseEvent(t, { bubbles: true }))
        );
      } else {
        // Close the opened menu if we couldn't find the item.
        sendEsc();
      }
    }, 120);
    return true;
  }

  function docsEnterFullScreen() {
    clickDocsMenuItem("View", "Full screen");
  }

  function enterImmersive() {
    immersive = true;
    browserEnterFS();
    docsEnterFullScreen();
    updateFullBtn();
    setTimeout(recenter, 300);
  }

  function exitImmersive() {
    immersive = false;
    browserExitFS();
    sendEsc(); // exit Docs full screen (Docs listens for Esc)
    updateFullBtn();
    setTimeout(recenter, 300);
  }

  function toggleImmersive() {
    if (immersive || document.fullscreenElement) exitImmersive();
    else enterImmersive();
  }

  function updateFullBtn() {
    /* no menu button anymore; kept as a no-op so fullscreen code stays intact */
  }

  // --- UI: invisible click zones in the margins beside the page ---

  let zoneLeft = null;
  let zoneRight = null;

  function ensureZones() {
    if (zoneLeft) return;

    zoneLeft = document.createElement("div");
    zoneLeft.id = "ebook-zone-left";
    zoneLeft.className = "ebook-zone";
    zoneLeft.addEventListener("click", prev);

    zoneRight = document.createElement("div");
    zoneRight.id = "ebook-zone-right";
    zoneRight.className = "ebook-zone";
    zoneRight.addEventListener("click", next);

    document.documentElement.appendChild(zoneLeft);
    document.documentElement.appendChild(zoneRight);
  }

  // Size the zones to the margins left/right of the current page, below the toolbar.
  function positionZones() {
    if (!zoneLeft || !scroller) return;

    const tiles = renderedTiles();
    if (!tiles.length) {
      zoneLeft.style.display = "none";
      zoneRight.style.display = "none";
      return;
    }

    // Use the tile closest to viewport center for horizontal extent.
    const vC = window.innerHeight / 2;
    let page = tiles[0];
    let bd = Infinity;
    for (const t of tiles) {
      const r = t.getBoundingClientRect();
      const d = Math.abs(r.top + r.height / 2 - vC);
      if (d < bd) { bd = d; page = t; }
    }
    const pr = page.getBoundingClientRect();

    // Vertical: start below the toolbar (top of the scroller) so Docs UI stays clickable.
    const top = Math.max(0, scroller.getBoundingClientRect().top);
    const height = window.innerHeight - top;

    const leftW = Math.max(0, pr.left);
    const rightX = pr.right;
    const rightW = Math.max(0, window.innerWidth - rightX);

    zoneLeft.style.display = leftW > 8 ? "block" : "none";
    zoneLeft.style.top = `${top}px`;
    zoneLeft.style.height = `${height}px`;
    zoneLeft.style.left = "0px";
    zoneLeft.style.width = `${leftW}px`;

    zoneRight.style.display = rightW > 8 ? "block" : "none";
    zoneRight.style.top = `${top}px`;
    zoneRight.style.height = `${height}px`;
    zoneRight.style.left = `${rightX}px`;
    zoneRight.style.width = `${rightW}px`;
  }

  function hideZones() {
    if (zoneLeft) zoneLeft.style.display = "none";
    if (zoneRight) zoneRight.style.display = "none";
  }

  function enable() {
    if (!measure()) {
      alert("No pages found. Turn on View → Print layout, then try again.");
      return;
    }
    active = true;
    document.documentElement.classList.add("ebook-on");
    ensureZones();
    goTo(currentIndex()); // snap to nearest page from wherever you are
    positionZones();
    console.log("[ebook step1] scroller:", scroller.className || scroller.id, "total:", totalPages());
  }

  function disable() {
    active = false;
    document.documentElement.classList.remove("ebook-on");
    if (immersive || document.fullscreenElement) exitImmersive();
    hideZones();
    console.log("[ebook step1] off");
  }

  function toggle() {
    if (active) disable();
    else enable();
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "TOGGLE") toggle();
  });

  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement) immersive = false;
    if (!active) return;
    setTimeout(() => { recenter(); positionZones(); }, 250);
  });

  window.addEventListener("resize", () => {
    if (active) positionZones();
  });

  console.log("[ebook mode] loaded — click-zone navigation");
})();
