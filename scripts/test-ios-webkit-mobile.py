#!/usr/bin/env python3
"""
Playwright WebKit iPhone Mobile Diagnostic & Test Script for myLife.

Tests:
  1. Layout & Overflow Audit (Giornata & NoteEditor) across:
     - closed keyboard
     - tap / focus (0ms, 50ms, 250ms)
     - simulated iOS virtual keyboard open (vv.height 844 -> 504)
     - toolbar submenu popover (.tb-split-caret -> [data-toolbar-popover="true"])
     - blur / simulated keyboard close (vv.height 504 -> 844)
  2. Tap-to-Write Experience (upper half vs lower half, Giornata & NoteEditor):
     - exact caret placement inside tapped paragraph
     - visual displacement dy on tap and on keyboard close
     - rAF trajectory sampling during simulated keyboard open
     - final caret visibility between fixed toolbar and keyboard
     - static preview (.giornata-static-preview) tap handoff & .mobile-kbd-bridge check
  3. Input Handlers (keydown, beforeinput, input, Backspace) in WebKit:
     - typing ("ciao mondo prova")
     - single Backspace in plain inline text
     - 5 individual rapid Backspace taps spaced 160ms apart
     - sustained Backspace hold simulation (12 ticks @ 55ms + deleteWordBackward)
     - structural Backspace (start of paragraph, start of bullet item, active selection)
"""

from __future__ import annotations

import json
import os
import signal
import socket
import subprocess
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
PORT = 4173
DEFAULT_URL = f"http://127.0.0.1:{PORT}/"


def pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])
IPHONE_UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1"
)

VIEWPORT_W = 390
VIEWPORT_H = 844
KBD_OPEN_VV_H = 504


def make_seed_payload() -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    today = now.strftime("%Y-%m-%d")
    d1 = (now - timedelta(days=1)).strftime("%Y-%m-%d")
    d2 = (now - timedelta(days=2)).strftime("%Y-%m-%d")
    ts = now.isoformat().replace("+00:00", "Z")

    def p(text: str) -> str:
        return f"<p>{text}</p>"

    sections = [
        {
            "id": "giornata",
            "name": "Giornata",
            "color": "sage",
            "isDefault": True,
            "sortOrder": 0,
            "createdAt": ts,
            "updatedAt": ts,
        },
        {
            "id": "progetto-alpha",
            "name": "Progetto Alpha",
            "color": "blue",
            "isDefault": False,
            "environmentId": "env_casa",
            "sortOrder": 1,
            "createdAt": ts,
            "updatedAt": ts,
        },
    ]

    bullet_html = (
        "<ul>"
        "<li><p>Primo punto elenco da verificare</p></li>"
        "<li><p>Secondo punto elenco con testo aggiuntivo</p></li>"
        "<li><p>Terzo punto elenco per test backspace strutturale</p></li>"
        "</ul>"
    )
    task_html = (
        '<ul data-type="taskList">'
        '<li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Task completato iniziale</p></div></li>'
        '<li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Task da completare su mobile</p></div></li>'
        "</ul>"
    )

    notes = [
        {
            "id": "note-g-today-1",
            "sectionId": "giornata",
            "environmentId": "env_casa",
            "dateIso": today,
            "title": "Mattina e priorità oggi",
            "contentHtml": (
                p("Riga 1 oggi: controllo email urgenti e pianificazione sprint mobile.")
                + p("Riga 2 oggi: verifica esperienza di scrittura su iPhone Safari 26.")
                + p("Riga 3 oggi: confronto con Apple Notes e Google Keep su focus e scroll.")
                + p("Riga 4 oggi: parola finale di prova per testare selezione e tastiera.")
                + bullet_html
                + p("Riga 5 oggi: paragrafo dopo la lista puntata per allungare la nota.")
                + p("Riga 6 oggi: ulteriore testo di riempimento per superare la metà schermo.")
                + p("Riga 7 oggi: chiusura della prima nota giornaliera con dettagli utili.")
            ),
            "linkedEvent": None,
            "createdAt": (now - timedelta(minutes=10)).isoformat().replace("+00:00", "Z"),
            "updatedAt": ts,
        },
        {
            "id": "note-g-today-2",
            "sectionId": "giornata",
            "environmentId": "env_casa",
            "dateIso": today,
            "title": "Riunione prodotto pomeriggio",
            "contentHtml": (
                p("Pomeriggio A: rivedere animazione tapparella chiusa e toolbar con tastiera.")
                + p("Pomeriggio B: testare il tocco nella metà bassa dello schermo quando compare la tastiera.")
                + p("Pomeriggio C: assicurarsi che il cursore cada esattamente dove tocco il testo.")
                + task_html
                + p("Pomeriggio D: note aggiuntive per mantenere un feed lungo e scorrevole.")
                + p("Pomeriggio E: riga intermedia per testare Backspace singolo e prolungato.")
                + p("Pomeriggio F: fine riunione con azioni concrete e scadenze chiare.")
            ),
            "linkedEvent": None,
            "createdAt": (now - timedelta(minutes=30)).isoformat().replace("+00:00", "Z"),
            "updatedAt": ts,
        },
        {
            "id": "note-g-d1-1",
            "sectionId": "giornata",
            "environmentId": "env_casa",
            "dateIso": d1,
            "title": "Appunti di ieri mattina",
            "contentHtml": (
                "".join(
                    p(f"Ieri mattina paragrafo {i}: contenuto di esempio realistico per il feed Giornata.")
                    for i in range(1, 9)
                )
            ),
            "linkedEvent": None,
            "createdAt": (now - timedelta(days=1, hours=2)).isoformat().replace("+00:00", "Z"),
            "updatedAt": ts,
        },
        {
            "id": "note-g-d1-2",
            "sectionId": "giornata",
            "environmentId": "env_casa",
            "dateIso": d1,
            "title": "Checklist tecnica ieri",
            "contentHtml": (
                bullet_html
                + "".join(
                    p(f"Ieri sera paragrafo {i}: verifica scroll nativo e assenza di overflow orizzontale.")
                    for i in range(1, 8)
                )
            ),
            "linkedEvent": None,
            "createdAt": (now - timedelta(days=1, hours=5)).isoformat().replace("+00:00", "Z"),
            "updatedAt": ts,
        },
        {
            "id": "note-g-d2-1",
            "sectionId": "giornata",
            "environmentId": "env_casa",
            "dateIso": d2,
            "title": "Archivio due giorni fa",
            "contentHtml": (
                "".join(
                    p(f"Due giorni fa paragrafo {i}: verifica lazy preview e bridge tastiera mobile.")
                    for i in range(1, 10)
                )
                + task_html
            ),
            "linkedEvent": None,
            "createdAt": (now - timedelta(days=2, hours=3)).isoformat().replace("+00:00", "Z"),
            "updatedAt": ts,
        },
        {
            "id": "note-long-alpha",
            "sectionId": "progetto-alpha",
            "environmentId": "env_casa",
            "dateIso": today,
            "title": "Specifica lunga Progetto Alpha",
            "contentHtml": (
                p("Paragrafo introduttivo del documento lungo per il test di NoteEditor su iPhone WebKit.")
                + bullet_html
                + "".join(
                    p(
                        f"Paragrafo {i:02d}: questo blocco di testo verifica la fluidità dello scorrimento, "
                        f"il posizionamento del cursore al tocco e la visibilità sopra la tastiera virtuale."
                    )
                    for i in range(2, 36)
                )
            ),
            "linkedEvent": None,
            "createdAt": ts,
            "updatedAt": ts,
        },
    ]

    return {"sections": sections, "notes": notes}


INIT_SCRIPT_TEMPLATE = r"""
(() => {
  // Non-intrusive visualViewport simulator: only activates when window.__iosKbdSim.open/set/close is called.
  const nativeVV = window.visualViewport;
  const listeners = new Map();
  let activeSim = null;

  function makeEventTarget(base) {
    return {
      addEventListener(type, fn, opts) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
        if (base && base.addEventListener) base.addEventListener(type, fn, opts);
      },
      removeEventListener(type, fn, opts) {
        if (listeners.has(type)) listeners.get(type).delete(fn);
        if (base && base.removeEventListener) base.removeEventListener(type, fn, opts);
      },
      dispatchEvent(ev) {
        const set = listeners.get(ev.type);
        if (set) {
          for (const fn of Array.from(set)) {
            try {
              if (typeof fn === 'function') fn.call(vvProxy, ev);
              else if (fn && typeof fn.handleEvent === 'function') fn.handleEvent(ev);
            } catch (err) {
              console.error('vv listener error', err);
            }
          }
        }
        return true;
      },
    };
  }

  const et = makeEventTarget(nativeVV);
  const vvProxy = {
    get width() { return activeSim ? activeSim.width : (nativeVV ? nativeVV.width : window.innerWidth); },
    get height() { return activeSim ? activeSim.height : (nativeVV ? nativeVV.height : window.innerHeight); },
    get offsetTop() { return activeSim ? activeSim.offsetTop : (nativeVV ? nativeVV.offsetTop : 0); },
    get offsetLeft() { return activeSim ? activeSim.offsetLeft : (nativeVV ? nativeVV.offsetLeft : 0); },
    get pageTop() { return activeSim ? (window.scrollY + activeSim.offsetTop) : (nativeVV ? nativeVV.pageTop : window.scrollY); },
    get pageLeft() { return activeSim ? (window.scrollX + activeSim.offsetLeft) : (nativeVV ? nativeVV.pageLeft : window.scrollX); },
    get scale() { return activeSim ? 1 : (nativeVV ? nativeVV.scale : 1); },
    addEventListener: et.addEventListener,
    removeEventListener: et.removeEventListener,
    dispatchEvent: et.dispatchEvent,
  };

  try {
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      get() { return vvProxy; },
    });
  } catch (e) {
    console.warn('Could not override window.visualViewport:', e);
  }

  window.__iosKbdSim = {
    getState() {
      return {
        active: Boolean(activeSim),
        width: vvProxy.width,
        height: vvProxy.height,
        offsetTop: vvProxy.offsetTop,
        innerHeight: window.innerHeight,
        scrollY: window.scrollY,
        kbdOpenClass: document.documentElement.classList.contains('mobile-kbd-open'),
      };
    },
    set(height, offsetTop = 0, emitScroll = false) {
      activeSim = {
        width: window.innerWidth,
        height,
        offsetTop,
        offsetLeft: 0,
      };
      vvProxy.dispatchEvent(new Event('resize'));
      if (emitScroll) vvProxy.dispatchEvent(new Event('scroll'));
      return this.getState();
    },
    reset() {
      activeSim = null;
      vvProxy.dispatchEvent(new Event('resize'));
      vvProxy.dispatchEvent(new Event('scroll'));
      return this.getState();
    },
  };

  // Global DOM event tracer for Suite 3
  window.__inputEvents = [];
  window.__recordInputEvents = false;

  function captureEvent(phase, ev) {
    if (!window.__recordInputEvents) return;
    const t = ev.target;
    const tag = t && t.tagName ? t.tagName : String(t);
    const cls = t && t.className && typeof t.className === 'string' ? t.className.slice(0, 60) : '';
    window.__inputEvents.push({
      t: Math.round(performance.now()),
      phase,
      type: ev.type,
      key: ev.key ?? null,
      keyCode: ev.keyCode ?? null,
      inputType: ev.inputType ?? null,
      data: ev.data ?? null,
      defaultPrevented: Boolean(ev.defaultPrevented),
      cancelable: Boolean(ev.cancelable),
      target: tag,
      cls,
    });
  }

  for (const name of ['keydown', 'keyup', 'beforeinput', 'input', 'compositionstart', 'compositionend']) {
    document.addEventListener(name, (ev) => captureEvent('capture', ev), true);
    document.addEventListener(name, (ev) => captureEvent('bubble', ev), false);
  }
})();
"""


def wait_for_server(url: str, timeout: float = 20.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as resp:
                if resp.status == 200:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError(f"Preview server at {url} did not become ready within {timeout}s")


def collect_layout_snapshot(page: Page, label: str) -> dict[str, Any]:
    return page.evaluate(
        """(label) => {
          const selectors = [
            'html', 'body', '#root', '.app-shell', '.workspace',
            '.giornata-sheet', '.editor-sheet',
            '.giornata-feed-scroll', '.editor-body-scroll',
            '.giornata-sticky-header', '.editor-top-shutter',
            '.top-bar'
          ];
          const items = {};
          for (const sel of selectors) {
            const el = document.querySelector(sel);
            if (!el) continue;
            const cs = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            items[sel] = {
              position: cs.position,
              display: cs.display,
              overflow: cs.overflow,
              overflowX: cs.overflowX,
              overflowY: cs.overflowY,
              height: cs.height,
              paddingTop: cs.paddingTop,
              paddingBottom: cs.paddingBottom,
              transform: cs.transform,
              scrollHeight: el.scrollHeight,
              clientHeight: el.clientHeight,
              scrollWidth: el.scrollWidth,
              clientWidth: el.clientWidth,
              scrollTop: Math.round(el.scrollTop),
              rectTop: Math.round(r.top * 10) / 10,
              rectBottom: Math.round(r.bottom * 10) / 10,
              rectHeight: Math.round(r.height * 10) / 10,
            };
          }
          const active = document.activeElement;
          return {
            label,
            kbdOpenClass: document.documentElement.classList.contains('mobile-kbd-open'),
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            docScrollWidth: document.documentElement.scrollWidth,
            horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
            windowScrollY: Math.round(window.scrollY),
            vv: {
              height: window.visualViewport ? window.visualViewport.height : null,
              offsetTop: window.visualViewport ? window.visualViewport.offsetTop : null,
            },
            vvhVar: document.documentElement.style.getPropertyValue('--vvh'),
            vvtVar: document.documentElement.style.getPropertyValue('--vvt'),
            activeElement: active ? {
              tag: active.tagName,
              cls: typeof active.className === 'string' ? active.className : '',
              contentEditable: active.isContentEditable,
            } : null,
            items,
          };
        }""",
        label,
    )


def diff_layout_flips(before: dict[str, Any], after: dict[str, Any]) -> list[dict[str, Any]]:
    flips = []
    for sel, b in before["items"].items():
        a = after["items"].get(sel)
        if not a:
            continue
        changed = {}
        for key in ("position", "overflow", "overflowY", "transform", "display"):
            if b[key] != a[key]:
                changed[key] = {"from": b[key], "to": a[key]}
        if changed:
            flips.append({"selector": sel, "changes": changed})
    return flips


def find_target_paragraph(page: Page, scroller_sel: str, min_y: float, max_y: float, prefer_static: bool = False) -> dict[str, Any] | None:
    return page.evaluate(
        """({ scrollerSel, minY, maxY, preferStatic }) => {
          const scroller = document.querySelector(scrollerSel);
          if (!scroller) return null;
          const ps = Array.from(scroller.querySelectorAll('.ProseMirror p, .giornata-static-preview p'));
          const candidates = [];
          for (let i = 0; i < ps.length; i++) {
            const el = ps[i];
            const txt = (el.textContent || '').trim();
            if (txt.length < 10) continue;
            const isStatic = Boolean(el.closest('.giornata-static-preview'));
            if (preferStatic && !isStatic) continue;
            const r = el.getBoundingClientRect();
            if (r.height <= 0 || r.width <= 0) continue;
            const midY = (r.top + r.bottom) / 2;
            if (midY >= minY && midY <= maxY) {
              candidates.push({
                index: i,
                isStatic,
                text: txt.slice(0, 50),
                x: Math.round(Math.min(r.right - 20, r.left + Math.min(r.width * 0.45, 140))),
                y: Math.round(midY),
                rectTop: Math.round(r.top * 10) / 10,
                rectBottom: Math.round(r.bottom * 10) / 10,
                rectHeight: Math.round(r.height * 10) / 10,
              });
            }
          }
          if (!candidates.length) return null;
          // pick one near middle of band
          const targetMid = (minY + maxY) / 2;
          candidates.sort((a, b) => Math.abs(a.y - targetMid) - Math.abs(b.y - targetMid));
          const chosen = candidates[0];
          const el = ps[chosen.index];
          el.setAttribute('data-pw-target', chosen.text);
          return chosen;
        }""",
        {"scrollerSel": scroller_sel, "minY": min_y, "maxY": max_y, "preferStatic": prefer_static},
    )


def clear_target_markers(page: Page) -> None:
    page.evaluate("document.querySelectorAll('[data-pw-target]').forEach(el => el.removeAttribute('data-pw-target'))")


def read_target_state(page: Page, target_text: str, scroller_sel: str) -> dict[str, Any]:
    return page.evaluate(
        """({ targetText, scrollerSel }) => {
          let el = document.querySelector('[data-pw-target]');
          if (!el) {
            // In case static preview swapped to live ProseMirror, locate paragraph by matching text
            const ps = Array.from(document.querySelectorAll('.ProseMirror p'));
            el = ps.find(p => (p.textContent || '').trim().startsWith(targetText.slice(0, 28))) || null;
          }
          const scroller = document.querySelector(scrollerSel);
          const header = document.querySelector('.giornata-sticky-header, .editor-top-shutter');
          const sel = window.getSelection();
          let anchorParagraphText = null;
          let caretInTarget = false;
          if (sel && sel.anchorNode) {
            const node = sel.anchorNode.nodeType === Node.ELEMENT_NODE ? sel.anchorNode : sel.anchorNode.parentElement;
            const ap = node && node.closest ? node.closest('p, li') : null;
            anchorParagraphText = ap ? (ap.textContent || '').trim().slice(0, 50) : null;
            if (el && (el === ap || el.contains(sel.anchorNode) || (anchorParagraphText && anchorParagraphText.startsWith(targetText.slice(0, 24))))) {
              caretInTarget = true;
            }
          }
          const active = document.activeElement;
          const r = el ? el.getBoundingClientRect() : null;
          const hr = header ? header.getBoundingClientRect() : null;
          return {
            found: Boolean(el),
            rectTop: r ? Math.round(r.top * 10) / 10 : null,
            rectBottom: r ? Math.round(r.bottom * 10) / 10 : null,
            headerBottom: hr ? Math.round(hr.bottom * 10) / 10 : null,
            windowScrollY: Math.round(window.scrollY),
            scrollerScrollTop: scroller ? Math.round(scroller.scrollTop) : null,
            kbdOpenClass: document.documentElement.classList.contains('mobile-kbd-open'),
            vvHeight: window.visualViewport ? window.visualViewport.height : null,
            vvOffsetTop: window.visualViewport ? window.visualViewport.offsetTop : null,
            activeTag: active ? active.tagName : null,
            activeClass: active && typeof active.className === 'string' ? active.className.slice(0, 60) : '',
            anchorParagraphText,
            caretInTarget,
            selCollapsed: sel ? sel.isCollapsed : null,
          };
        }""",
        {"targetText": target_text, "scrollerSel": scroller_sel},
    )


def run_tap_scenario(
    page: Page,
    name: str,
    scroller_sel: str,
    min_y: float,
    max_y: float,
    scroll_to_top: int | None = None,
    prefer_static: bool = False,
    vv_pan_offset: int = 0,
) -> dict[str, Any]:
    # Reset keyboard & blur cleanly first
    page.evaluate(
        """() => {
          if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
          window.__iosKbdSim.reset();
        }"""
    )
    page.wait_for_timeout(450)
    clear_target_markers(page)

    if scroll_to_top is not None:
        page.evaluate(
            """({ scrollerSel, top }) => {
              if (document.documentElement.classList.contains('mobile-doc-scroll')) {
                document.documentElement.dataset.ignoreTopbarScrollUntil = String(performance.now() + 500);
                window.scrollTo(0, top);
              } else {
                const s = document.querySelector(scrollerSel);
                if (s) s.scrollTop = top;
              }
            }""",
            {"scrollerSel": scroller_sel, "top": scroll_to_top},
        )
        page.wait_for_timeout(200)

    target = find_target_paragraph(page, scroller_sel, min_y, max_y, prefer_static=prefer_static)
    if not target:
        return {"name": name, "status": "SKIP", "reason": f"No paragraph found in y=[{min_y}, {max_y}] (prefer_static={prefer_static})"}

    before_layout = collect_layout_snapshot(page, f"{name}:before")
    before_state = read_target_state(page, target["text"], scroller_sel)

    # Start rAF sampler for trajectory analysis during tap + keyboard open
    page.evaluate(
        """(targetText) => {
          window.__rafSamples = [];
          window.__rafStart = performance.now();
          window.__rafRunning = true;
          function tick() {
            if (!window.__rafRunning) return;
            let el = document.querySelector('[data-pw-target]');
            if (!el) {
              const ps = Array.from(document.querySelectorAll('.ProseMirror p'));
              el = ps.find(p => (p.textContent || '').trim().startsWith(targetText.slice(0, 28))) || null;
            }
            const r = el ? el.getBoundingClientRect() : null;
            window.__rafSamples.push({
              ms: Math.round(performance.now() - window.__rafStart),
              winY: Math.round(window.scrollY),
              rectTop: r ? Math.round(r.top * 10) / 10 : null,
              vvH: window.visualViewport ? window.visualViewport.height : null,
              vvT: window.visualViewport ? window.visualViewport.offsetTop : null,
              kbd: document.documentElement.classList.contains('mobile-kbd-open'),
            });
            if (performance.now() - window.__rafStart < 1200) {
              requestAnimationFrame(tick);
            }
          }
          requestAnimationFrame(tick);
        }""",
        target["text"],
    )

    page.touchscreen.tap(target["x"], target["y"])

    s0 = read_target_state(page, target["text"], scroller_sel)
    page.wait_for_timeout(50)
    s50 = read_target_state(page, target["text"], scroller_sel)
    page.wait_for_timeout(100)
    s150 = read_target_state(page, target["text"], scroller_sel)
    page.wait_for_timeout(200)
    s350 = read_target_state(page, target["text"], scroller_sel)
    after_tap_layout = collect_layout_snapshot(page, f"{name}:after-tap-350ms")

    # Simulate iOS Safari virtual keyboard opening (optionally with an initial vv.offsetTop pan!)
    if vv_pan_offset > 0:
        page.evaluate(f"window.__iosKbdSim.set({KBD_OPEN_VV_H}, {vv_pan_offset}, true)")
        page.wait_for_timeout(45)
        page.evaluate(f"window.__iosKbdSim.set({KBD_OPEN_VV_H}, 0, true)")
    else:
        page.evaluate(f"window.__iosKbdSim.set({KBD_OPEN_VV_H}, 0, false)")

    page.wait_for_timeout(700)
    s_kbd_open = read_target_state(page, target["text"], scroller_sel)
    kbd_open_layout = collect_layout_snapshot(page, f"{name}:kbd-open")

    samples = page.evaluate(
        """() => {
          window.__rafRunning = false;
          return window.__rafSamples || [];
        }"""
    )

    # Compute intermediate jumps & direction reversals in rectTop
    tops = [s["rectTop"] for s in samples if s["rectTop"] is not None]
    win_ys = [s["winY"] for s in samples]
    jumps = 0
    reversals = 0
    last_dir = 0
    for i in range(1, len(tops)):
        d = tops[i] - tops[i - 1]
        if abs(d) > 8:
            jumps += 1
        if abs(d) > 2:
            cur_dir = 1 if d > 0 else -1
            if last_dir != 0 and cur_dir != last_dir:
                reversals += 1
            last_dir = cur_dir

    # Blur & close keyboard
    page.evaluate(
        """() => {
          if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
          window.__iosKbdSim.reset();
        }"""
    )
    page.wait_for_timeout(450)
    s_after_close = read_target_state(page, target["text"], scroller_sel)
    after_close_layout = collect_layout_snapshot(page, f"{name}:after-close")

    dy_tap_0 = round(s0["rectTop"] - before_state["rectTop"], 1) if (s0["rectTop"] is not None and before_state["rectTop"] is not None) else None
    dy_tap_50 = round(s50["rectTop"] - before_state["rectTop"], 1) if (s50["rectTop"] is not None and before_state["rectTop"] is not None) else None
    dy_tap_350 = round(s350["rectTop"] - before_state["rectTop"], 1) if (s350["rectTop"] is not None and before_state["rectTop"] is not None) else None
    dy_kbd_vs_before = round(s_kbd_open["rectTop"] - before_state["rectTop"], 1) if (s_kbd_open["rectTop"] is not None and before_state["rectTop"] is not None) else None
    dy_close_vs_before = round(s_after_close["rectTop"] - before_state["rectTop"], 1) if (s_after_close["rectTop"] is not None and before_state["rectTop"] is not None) else None

    toolbar_bottom = s_kbd_open["headerBottom"] or 54
    visible_above_kbd = (
        s_kbd_open["rectTop"] is not None
        and s_kbd_open["rectBottom"] is not None
        and s_kbd_open["rectTop"] >= toolbar_bottom - 2
        and s_kbd_open["rectBottom"] <= KBD_OPEN_VV_H - 12
    )

    flips_on_tap = diff_layout_flips(before_layout, after_tap_layout)
    flips_on_kbd = diff_layout_flips(before_layout, kbd_open_layout)
    flips_on_close = diff_layout_flips(kbd_open_layout, after_close_layout)

    ancestor_selectors = {
        "html", "body", "#root", ".app-shell", ".workspace",
        ".giornata-sheet", ".editor-sheet",
        ".giornata-feed-scroll", ".editor-body-scroll",
    }
    bad_flips_on_tap = []
    for f in flips_on_tap:
        sel = f["selector"]
        ch = f["changes"]
        if sel in ancestor_selectors and ("position" in ch or "overflow" in ch or "overflowY" in ch):
            bad_flips_on_tap.append(f)
        elif sel in (".giornata-sticky-header", ".editor-top-shutter") and "position" in ch:
            bad_flips_on_tap.append(f)

    # Check status
    issues = []
    if not s_kbd_open["caretInTarget"]:
        issues.append(f"CARET_MISS (landed on '{s_kbd_open['anchorParagraphText']}', expected '{target['text'][:30]}')")
    if dy_tap_350 is not None and abs(dy_tap_350) > 2:
        issues.append(f"TAP_JUMP ({dy_tap_350}px before keyboard even opened)")
    if not visible_above_kbd:
        issues.append(f"OCCLUDED_OR_OUT (rect=[{s_kbd_open['rectTop']}, {s_kbd_open['rectBottom']}], band=[{toolbar_bottom}, {KBD_OPEN_VV_H - 12}])")
    if reversals >= 2:
        issues.append(f"SCROLL_OSCILLATION ({reversals} direction reversals, {jumps} big jumps)")
    if bad_flips_on_tap:
        issues.append(f"LAYOUT_FLIP_ON_TAP ({len(bad_flips_on_tap)} ancestor/header selectors flipped position/overflow)")
    if kbd_open_layout["horizontalOverflow"]:
        issues.append("HORIZONTAL_OVERFLOW_KBD_OPEN")
    # If the keyboard did NOT have to scroll to reveal the caret (upper half), closing must not jump >2px
    if before_state["rectBottom"] is not None and before_state["rectBottom"] <= KBD_OPEN_VV_H - 24:
        if dy_close_vs_before is not None and abs(dy_close_vs_before) > 2:
            issues.append(f"CLOSE_JUMP ({dy_close_vs_before}px vs before tap)")

    return {
        "name": name,
        "status": "FAIL" if issues else "PASS",
        "issues": issues,
        "target": target,
        "before": before_state,
        "timeline": {"0ms": s0, "50ms": s50, "150ms": s150, "350ms": s350, "kbd_open": s_kbd_open, "after_close": s_after_close},
        "deltas": {
            "dy_tap_0ms": dy_tap_0,
            "dy_tap_50ms": dy_tap_50,
            "dy_tap_350ms": dy_tap_350,
            "dy_kbd_vs_before": dy_kbd_vs_before,
            "dy_close_vs_before": dy_close_vs_before,
        },
        "visibleAboveKeyboard": visible_above_kbd,
        "toolbarBottom": toolbar_bottom,
        "trajectoryStats": {
            "sampleCount": len(samples),
            "bigJumpsOver8px": jumps,
            "directionReversals": reversals,
            "minRectTop": min(tops) if tops else None,
            "maxRectTop": max(tops) if tops else None,
            "minWinY": min(win_ys) if win_ys else None,
            "maxWinY": max(win_ys) if win_ys else None,
            "keySamples": samples[:: max(1, len(samples) // 12)],
        },
        "layoutFlipsOnTap": flips_on_tap,
        "layoutFlipsOnKbd": flips_on_kbd,
        "layoutFlipsOnClose": flips_on_close,
        "beforeHorizontalOverflow": before_layout["horizontalOverflow"],
        "kbdOpenHorizontalOverflow": kbd_open_layout["horizontalOverflow"],
    }


def run_toolbar_popover_test(page: Page, context_name: str, scroller_sel: str) -> dict[str, Any]:
    page.evaluate(
        """() => {
          window.__iosKbdSim.reset();
        }"""
    )
    page.wait_for_timeout(200)
    target = find_target_paragraph(page, scroller_sel, 180, 420)
    if not target:
        return {"name": f"{context_name}:toolbar-popover", "status": "SKIP", "reason": "No target paragraph"}
    page.touchscreen.tap(target["x"], target["y"])
    page.wait_for_timeout(150)
    page.evaluate(f"window.__iosKbdSim.set({KBD_OPEN_VV_H}, 0, false)")
    page.wait_for_timeout(300)

    caret_info = page.evaluate(
        """() => {
          const carets = Array.from(document.querySelectorAll('.tb-split-caret'));
          const visible = carets.filter(el => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && el.offsetParent !== null;
          });
          if (!visible.length) return null;
          const el = visible[0];
          el.scrollIntoView({ inline: 'center', block: 'nearest' });
          const r = el.getBoundingClientRect();
          return {
            x: Math.round(r.left + r.width / 2),
            y: Math.round(r.top + r.height / 2),
            w: Math.round(r.width),
            h: Math.round(r.height),
            title: el.getAttribute('title') || el.getAttribute('aria-label') || '',
          };
        }"""
    )
    if not caret_info:
        return {"name": f"{context_name}:toolbar-popover", "status": "SKIP", "reason": "No visible .tb-split-caret"}

    page.touchscreen.tap(caret_info["x"], caret_info["y"])
    page.wait_for_timeout(350)
    pop = page.evaluate(
        """() => {
          const el = document.querySelector('[data-toolbar-popover="true"]');
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return {
            open: true,
            top: Math.round(r.top),
            bottom: Math.round(r.bottom),
            left: Math.round(r.left),
            right: Math.round(r.right),
            insideVv: r.top >= 0 && r.bottom <= (window.visualViewport ? window.visualViewport.height : window.innerHeight) + 2,
          };
        }"""
    )
    # Close popover & keyboard
    page.keyboard.press("Escape")
    page.wait_for_timeout(150)
    page.evaluate(
        """() => {
          if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
          window.__iosKbdSim.reset();
        }"""
    )
    page.wait_for_timeout(200)
    ok = bool(pop and pop["open"] and pop["insideVv"])
    return {
        "name": f"{context_name}:toolbar-popover",
        "status": "PASS" if ok else "FAIL",
        "caret": caret_info,
        "popover": pop,
    }


def clear_events(page: Page) -> None:
    page.evaluate("window.__inputEvents = []; window.__recordInputEvents = true;")


def read_events(page: Page) -> list[dict[str, Any]]:
    return page.evaluate("() => { window.__recordInputEvents = false; return window.__inputEvents; }")


def run_input_handler_suite(page: Page, context_name: str, scroller_sel: str) -> dict[str, Any]:
    results: dict[str, Any] = {"context": context_name, "tests": {}}

    # Focus a fresh paragraph in the live editor (prefer a note containing a bullet list <ul>)
    page.evaluate("window.__iosKbdSim.reset()")
    page.wait_for_timeout(250)
    target = page.evaluate(
        """(scrollerSel) => {
          const scroller = document.querySelector(scrollerSel);
          if (!scroller) return null;
          const pms = Array.from(scroller.querySelectorAll('.ProseMirror'));
          const preferredPm = pms.find(pm => pm.querySelector('ul:not([data-type="taskList"]) li')) || pms[0];
          if (!preferredPm) return null;
          const p = Array.from(preferredPm.querySelectorAll(':scope > p')).find(el => (el.textContent || '').trim().length >= 12);
          if (!p) return null;
          p.scrollIntoView({ block: 'center', behavior: 'auto' });
          const r = p.getBoundingClientRect();
          return {
            x: Math.round(Math.min(r.right - 20, r.left + Math.min(r.width * 0.45, 140))),
            y: Math.round((r.top + r.bottom) / 2),
            text: (p.textContent || '').trim().slice(0, 50),
          };
        }""",
        scroller_sel,
    )
    if not target:
        target = find_target_paragraph(page, scroller_sel, 180, 480)
    if not target:
        return {"context": context_name, "status": "SKIP", "reason": "No paragraph to focus"}

    page.touchscreen.tap(target["x"], target["y"])
    page.wait_for_timeout(200)
    page.evaluate(f"window.__iosKbdSim.set({KBD_OPEN_VV_H}, 0, false)")
    page.wait_for_timeout(250)

    # Check editor DOM attributes
    attrs = page.evaluate(
        """() => {
          const ae = document.activeElement;
          return ae ? {
            tag: ae.tagName,
            contentEditable: ae.contentEditable,
            autocapitalize: ae.getAttribute('autocapitalize'),
            autocorrect: ae.getAttribute('autocorrect'),
            spellcheck: ae.getAttribute('spellcheck'),
            enterkeyhint: ae.getAttribute('enterkeyhint'),
            inputmode: ae.getAttribute('inputmode'),
          } : null;
        }"""
    )
    results["editorAttrs"] = attrs

    # Put caret at the end of the active paragraph via JS for deterministic text checks
    def set_caret_end_of_active_p() -> str:
        return page.evaluate(
            """() => {
              const sel = window.getSelection();
              const anchor = sel && sel.anchorNode ? (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement) : null;
              const p = anchor && anchor.closest ? anchor.closest('p') : document.querySelector('.ProseMirror p');
              if (!p) return '';
              const range = document.createRange();
              range.selectNodeContents(p);
              range.collapse(false);
              sel.removeAllRanges();
              sel.addRange(range);
              return p.textContent || '';
            }"""
        )

    def get_active_p_text() -> str:
        return page.evaluate(
            """() => {
              const sel = window.getSelection();
              const anchor = sel && sel.anchorNode ? (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement) : null;
              const p = anchor && anchor.closest ? anchor.closest('p') : null;
              return p ? (p.textContent || '') : '';
            }"""
        )

    # 3a. Typing
    base_text = set_caret_end_of_active_p()
    page.wait_for_timeout(80)
    clear_events(page)
    typed = " ciao mondo prova"
    page.keyboard.type(typed, delay=20)
    page.wait_for_timeout(120)
    evs_type = read_events(page)
    after_type = get_active_p_text()
    type_prevented = [e for e in evs_type if e["defaultPrevented"]]
    type_ok = after_type == base_text + typed and len(type_prevented) == 0
    results["tests"]["3a_typing"] = {
        "status": "PASS" if type_ok else "FAIL",
        "expectedSuffix": typed,
        "actualEnd": after_type[-len(typed) - 6 :],
        "eventCounts": {
            "keydown": sum(1 for e in evs_type if e["type"] == "keydown" and e["phase"] == "capture"),
            "beforeinput": sum(1 for e in evs_type if e["type"] == "beforeinput" and e["phase"] == "capture"),
            "input": sum(1 for e in evs_type if e["type"] == "input" and e["phase"] == "capture"),
        },
        "defaultPreventedEvents": type_prevented,
    }

    # 3b. Single Backspace in plain inline text
    before_bs1 = get_active_p_text()
    clear_events(page)
    page.keyboard.press("Backspace")
    page.wait_for_timeout(100)
    evs_bs1 = read_events(page)
    after_bs1 = get_active_p_text()
    bs1_prevented = [e for e in evs_bs1 if e["defaultPrevented"]]
    bs1_ok = after_bs1 == before_bs1[:-1] and len(bs1_prevented) == 0
    results["tests"]["3b_single_backspace"] = {
        "status": "PASS" if bs1_ok else "FAIL",
        "charsRemoved": len(before_bs1) - len(after_bs1),
        "events": evs_bs1,
    }

    # 3c. 5 rapid individual Backspace taps spaced 160ms apart
    before_bs5 = get_active_p_text()
    clear_events(page)
    for _ in range(5):
        page.keyboard.press("Backspace")
        page.wait_for_timeout(160)
    evs_bs5 = read_events(page)
    after_bs5 = get_active_p_text()
    removed5 = len(before_bs5) - len(after_bs5)
    bs5_prevented = [e for e in evs_bs5 if e["defaultPrevented"]]
    results["tests"]["3c_five_taps_160ms"] = {
        "status": "PASS" if (removed5 == 5 and not bs5_prevented) else "FAIL",
        "charsRemoved": removed5,
        "expected": 5,
        "defaultPreventedEvents": bs5_prevented,
    }

    # 3d. Sustained Backspace hold simulation (12 rapid ticks @ 55ms)
    # First re-append enough text so we don't hit start of paragraph
    page.keyboard.type(" alpha beta gamma delta epsilon", delay=10)
    page.wait_for_timeout(100)
    before_hold = get_active_p_text()
    clear_events(page)
    for _ in range(12):
        page.keyboard.press("Backspace")
        page.wait_for_timeout(55)
    evs_hold = read_events(page)
    after_hold = get_active_p_text()
    hold_removed = len(before_hold) - len(after_hold)
    hold_keydown_prevented = [e for e in evs_hold if e["type"] == "keydown" and e["defaultPrevented"]]

    # Also test synthetic deleteWordBackward beforeinput (what iOS UIKit fires mid-hold)
    before_word = get_active_p_text()
    clear_events(page)
    word_dispatch_res = page.evaluate(
        """() => {
          const ae = document.activeElement;
          const ev = new InputEvent('beforeinput', {
            bubbles: true,
            cancelable: true,
            inputType: 'deleteWordBackward',
          });
          const notCanceled = ae.dispatchEvent(ev);
          return { notCanceled, defaultPrevented: ev.defaultPrevented };
        }"""
    )
    page.wait_for_timeout(100)
    evs_word = read_events(page)
    after_word = get_active_p_text()
    word_removed = len(before_word) - len(after_word)
    results["tests"]["3d_sustained_hold_and_word_delete"] = {
        "status": "PASS" if (hold_removed >= 12 and not hold_keydown_prevented and word_dispatch_res["notCanceled"] and not word_dispatch_res["defaultPrevented"]) else "FAIL",
        "holdTicks": 12,
        "holdCharsRemoved": hold_removed,
        "beforeHoldEnd": before_hold[-30:],
        "afterHoldEnd": after_hold[-30:],
        "keydownDefaultPrevented": hold_keydown_prevented,
        "deleteWordBackward": {
            "dispatch": word_dispatch_res,
            "note": "On iOS plain inline text, MobileBackspaceAccel returns false so native UIKit owns word-delete hold-repeat (untrusted synthetic events have no native default action).",
            "charsRemoved": word_removed,
            "beforeEnd": before_word[-25:],
            "afterEnd": after_word[-25:],
            "events": evs_word[:8],
        },
    }

    # 3e. Structural Backspace checks:
    #   (i) Start of second paragraph
    struct_p = page.evaluate(
        """() => {
          const pm = document.activeElement && document.activeElement.closest('.ProseMirror');
          if (!pm) return null;
          const ps = Array.from(pm.querySelectorAll(':scope > p'));
          if (ps.length < 2) return null;
          const p2 = ps[1];
          const range = document.createRange();
          range.setStart(p2, 0);
          range.collapse(true);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          return { pCountBefore: ps.length, p2Start: (p2.textContent || '').slice(0, 20) };
        }"""
    )
    if struct_p:
        clear_events(page)
        page.keyboard.press("Backspace")
        page.wait_for_timeout(160)
        evs_sp = read_events(page)
        p_count_after = page.evaluate(
            "document.activeElement?.closest('.ProseMirror')?.querySelectorAll(':scope > p').length ?? -1"
        )
        kd_prev = [e for e in evs_sp if e["type"] == "keydown" and e["defaultPrevented"]]
        results["tests"]["3e_structural_paragraph_start"] = {
            "status": "PASS" if (not kd_prev and p_count_after == struct_p["pCountBefore"] - 1) else "FAIL",
            "pCountBefore": struct_p["pCountBefore"],
            "pCountAfter": p_count_after,
            "keydownDefaultPrevented": kd_prev,
            "events": evs_sp,
        }
    else:
        results["tests"]["3e_structural_paragraph_start"] = {"status": "SKIP"}

    #   (ii) Start of bullet list item
    struct_li = page.evaluate(
        """() => {
          const pm = document.activeElement && document.activeElement.closest('.ProseMirror');
          if (!pm) return null;
          const li = pm.querySelector('ul:not([data-type="taskList"]) li');
          if (!li) return null;
          const p = li.querySelector('p') || li;
          const range = document.createRange();
          range.setStart(p, 0);
          range.collapse(true);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          return { liCountBefore: pm.querySelectorAll('ul:not([data-type="taskList"]) li').length, text: (p.textContent || '').slice(0, 25) };
        }"""
    )
    if struct_li:
        clear_events(page)
        page.keyboard.press("Backspace")
        page.wait_for_timeout(160)
        evs_li1 = read_events(page)
        after_step1 = page.evaluate(
            """() => {
              const li = document.activeElement?.closest('.ProseMirror')?.querySelector('ul:not([data-type="taskList"]) li');
              return {
                hidden: Boolean(li && li.hasAttribute('data-bullet-hidden')),
                liCount: document.activeElement?.closest('.ProseMirror')?.querySelectorAll('ul:not([data-type="taskList"]) li').length ?? -1,
              };
            }"""
        )
        clear_events(page)
        page.keyboard.press("Backspace")
        page.wait_for_timeout(160)
        evs_li2 = read_events(page)
        li_count_after = page.evaluate(
            "document.activeElement?.closest('.ProseMirror')?.querySelectorAll('ul:not([data-type=\"taskList\"]) li').length ?? -1"
        )
        kd_prev = [e for e in (evs_li1 + evs_li2) if e["type"] == "keydown" and e["defaultPrevented"]]
        ok_bullet = (
            not kd_prev
            and after_step1["hidden"]
            and li_count_after == struct_li["liCountBefore"] - 1
        )
        results["tests"]["3e_structural_bullet_start"] = {
            "status": "PASS" if ok_bullet else "FAIL",
            "liCountBefore": struct_li["liCountBefore"],
            "step1HiddenAttr": after_step1["hidden"],
            "step1LiCount": after_step1["liCount"],
            "liCountAfter": li_count_after,
            "keydownDefaultPrevented": kd_prev,
            "events": evs_li1 + evs_li2,
        }
    else:
        results["tests"]["3e_structural_bullet_start"] = {"status": "SKIP"}

    #   (iii) Backspace with active text selection
    sel_info = page.evaluate(
        """() => {
          const pm = document.activeElement && document.activeElement.closest('.ProseMirror');
          if (!pm) return null;
          const p = pm.querySelector(':scope > p');
          if (!p || !p.firstChild || p.firstChild.nodeType !== 3 || p.firstChild.textContent.length < 10) return null;
          const range = document.createRange();
          range.setStart(p.firstChild, 0);
          range.setEnd(p.firstChild, 6);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          return { before: p.textContent, selected: sel.toString() };
        }"""
    )
    if sel_info:
        clear_events(page)
        page.keyboard.press("Backspace")
        page.wait_for_timeout(160)
        evs_sel = read_events(page)
        after_sel = page.evaluate(
            "document.activeElement?.closest('.ProseMirror')?.querySelector(':scope > p')?.textContent || ''"
        )
        kd_prev = [e for e in evs_sel if e["type"] == "keydown" and e["defaultPrevented"]]
        expected = sel_info["before"][6:]
        results["tests"]["3e_structural_selection_delete"] = {
            "status": "PASS" if (not kd_prev and after_sel == expected) else "FAIL",
            "selected": sel_info["selected"],
            "removedLen": len(sel_info["before"]) - len(after_sel),
            "matchesExpected": after_sel == expected,
            "keydownDefaultPrevented": kd_prev,
            "events": evs_sel,
        }
    else:
        results["tests"]["3e_structural_selection_delete"] = {"status": "SKIP"}

    # Clean up
    page.evaluate("if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); window.__iosKbdSim.reset();")
    page.wait_for_timeout(200)
    return results


def navigate_to_note_editor(page: Page) -> bool:
    # Open mobile sidebar menu via .mobile-inline-menu-btn -> Progetto Alpha -> note-long-alpha
    try:
        if page.locator(".editor-body-scroll").is_visible():
            return True
        page.evaluate(
            """() => {
              if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
              window.__iosKbdSim.reset();
              if (document.documentElement.classList.contains('mobile-doc-scroll')) {
                window.scrollTo(0, 0);
              } else {
                const s = document.querySelector('.giornata-feed-scroll');
                if (s) s.scrollTop = 0;
              }
            }"""
        )
        page.wait_for_timeout(450)
        menu_btn = page.locator(".mobile-inline-menu-btn").first
        menu_btn.click(timeout=5000)
        page.wait_for_timeout(400)
        page.get_by_text("Progetto Alpha", exact=False).first.click(timeout=5000)
        page.wait_for_timeout(450)
        if page.locator(".editor-body-scroll").is_visible():
            return True
        note_item = page.get_by_text("Specifica lunga Progetto Alpha", exact=False).first
        if note_item.is_visible():
            note_item.click(timeout=5000)
            page.wait_for_timeout(500)
        return page.locator(".editor-body-scroll").is_visible()
    except Exception as e:
        print(f"[WARN] Could not navigate to NoteEditor: {e}", file=sys.stderr)
        return False


def run_overscroll_behind_tall_toolbar_test(page: Page, anchor_top: int) -> dict[str, Any]:
    """Reproduces IMG_2267.png: Dynamic Island tall toolbar (~113px) + iOS overscrolling caret behind it."""
    page.evaluate(
        """(top) => {
          if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
          window.__iosKbdSim.reset();
          const styleId = 'pw-tall-toolbar-sim';
          document.getElementById(styleId)?.remove();
          const st = document.createElement('style');
          st.id = styleId;
          st.textContent = 'html.mobile-kbd-open .giornata-sticky-header { padding-top: 59px !important; }';
          document.head.appendChild(st);
          document.documentElement.dataset.ignoreTopbarScrollUntil = String(performance.now() + 500);
          window.scrollTo(0, top);
        }""",
        anchor_top,
    )
    page.wait_for_timeout(300)
    clear_target_markers(page)
    target = find_target_paragraph(page, ".giornata-feed-scroll", 220, 480)
    if not target:
        page.evaluate("document.getElementById('pw-tall-toolbar-sim')?.remove();")
        return {"name": "giornata:overscroll-behind-tall-toolbar", "status": "SKIP", "reason": "No target paragraph"}

    page.touchscreen.tap(target["x"], target["y"])
    page.wait_for_timeout(180)
    # Simulate keyboard open (460px visible height) AND iOS overscrolling actual focused caret behind 114px toolbar (screenTop ~ 85px)
    overscrolled = page.evaluate(
        """() => {
          const getCaret = () => {
            const sel = window.getSelection();
            if (!sel || !sel.rangeCount) return null;
            const range = sel.getRangeAt(0).cloneRange();
            range.collapse(true);
            const rects = range.getClientRects();
            if (rects.length && rects[0].height > 0) return rects[0];
            const rr = range.getBoundingClientRect();
            if (rr.height > 0) return rr;
            const node = sel.anchorNode && sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
            const p = node && node.closest ? node.closest('p') : node;
            return p ? p.getBoundingClientRect() : null;
          };
          const r = getCaret();
          if (!r) return null;
          const nextWinY = Math.max(0, Math.round(window.scrollY + (r.top - 85)));
          document.documentElement.dataset.ignoreTopbarScrollUntil = String(performance.now() + 500);
          window.scrollTo(0, nextWinY);
          window.__iosKbdSim.set(460, 0, true);
          const afterR = getCaret();
          return { forcedTop: afterR ? Math.round(afterR.top * 10) / 10 : null, winY: Math.round(window.scrollY) };
        }"""
    )
    page.wait_for_timeout(650)
    final = page.evaluate(
        """() => {
          const sel = window.getSelection();
          let r = null;
          if (sel && sel.rangeCount) {
            const range = sel.getRangeAt(0).cloneRange();
            range.collapse(true);
            const rects = range.getClientRects();
            if (rects.length && rects[0].height > 0) r = rects[0];
            else {
              const rr = range.getBoundingClientRect();
              if (rr.height > 0) r = rr;
              else {
                const node = sel.anchorNode && sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
                const p = node && node.closest ? node.closest('p') : node;
                if (p) r = p.getBoundingClientRect();
              }
            }
          }
          const h = document.querySelector('.giornata-sticky-header');
          const hr = h ? h.getBoundingClientRect() : null;
          return {
            rectTop: r ? Math.round(r.top * 10) / 10 : null,
            rectBottom: r ? Math.round(r.bottom * 10) / 10 : null,
            headerBottom: hr ? Math.round(hr.bottom * 10) / 10 : null,
            headerHeight: hr ? Math.round(hr.height * 10) / 10 : null,
            windowScrollY: Math.round(window.scrollY),
            vvHeight: window.visualViewport ? window.visualViewport.height : null,
          };
        }"""
    )
    page.evaluate(
        """() => {
          document.getElementById('pw-tall-toolbar-sim')?.remove();
          if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
          window.__iosKbdSim.reset();
        }"""
    )
    page.wait_for_timeout(250)
    hb = final["headerBottom"] or 113
    ok = (
        final["rectTop"] is not None
        and final["rectBottom"] is not None
        and final["rectTop"] >= hb + 10
        and final["rectBottom"] <= 460 - 12
    )
    return {
        "name": "giornata:overscroll-behind-tall-toolbar",
        "status": "PASS" if ok else "FAIL",
        "overscrolled": overscrolled,
        "final": final,
    }


def run_scroll_jump_button_test(page: Page) -> dict[str, Any]:
    """Verifies floating ScrollJumpButton works on mobile native document scroll (down & up)."""
    page.evaluate(
        """async () => {
          if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
          window.__iosKbdSim.reset();
          document.documentElement.dataset.ignoreTopbarScrollUntil = String(performance.now() + 500);
          window.scrollTo(0, 0);
          void document.documentElement.offsetHeight;
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        }"""
    )
    page.wait_for_timeout(350)
    # Trigger downward scroll and flush WebKit layout/rAF so native scroll fires reliably
    page.evaluate(
        """async () => {
          window.scrollTo(0, 600);
          void document.documentElement.offsetHeight;
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        }"""
    )
    page.wait_for_timeout(250)
    btn_down = page.locator('button[aria-label="Vai in fondo"]')
    down_visible = btn_down.is_visible()
    if not down_visible:
        # Retry a small wheel/scroll nudge in case headless WebKit deferred the first scroll event
        page.evaluate(
            """async () => {
              window.scrollTo(0, 720);
              void document.documentElement.offsetHeight;
              await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            }"""
        )
        page.wait_for_timeout(250)
        down_visible = btn_down.is_visible()
    down_rect = page.evaluate(
        """() => {
          const b = document.querySelector('button[aria-label="Vai in fondo"]');
          if (!b) return null;
          const r = b.getBoundingClientRect();
          return {
            top: Math.round(r.top),
            bottom: Math.round(r.bottom),
            left: Math.round(r.left),
            right: Math.round(r.right),
            inViewport: r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth,
          };
        }"""
    )
    if not down_visible or not down_rect or not down_rect["inViewport"]:
        return {
            "name": "note-editor:scroll-jump-button",
            "status": "FAIL",
            "step": "down-button-visibility",
            "downVisible": down_visible,
            "downRect": down_rect,
        }

    # Tap down button and wait for smooth scroll toward note bottom
    btn_down.tap()
    page.wait_for_timeout(900)
    after_down_y = page.evaluate("Math.round(window.scrollY)")

    # Scroll up slightly to reveal "Torna in alto"
    page.evaluate(
        """async () => {
          window.scrollTo(0, Math.max(0, window.scrollY - 250));
          void document.documentElement.offsetHeight;
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        }"""
    )
    page.wait_for_timeout(250)
    btn_up = page.locator('button[aria-label="Torna in alto"]')
    up_visible = btn_up.is_visible()
    if not up_visible:
        page.evaluate(
            """async () => {
              window.scrollTo(0, Math.max(0, window.scrollY - 160));
              void document.documentElement.offsetHeight;
              await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            }"""
        )
        page.wait_for_timeout(250)
        up_visible = btn_up.is_visible()
    if not up_visible:
        return {
            "name": "note-editor:scroll-jump-button",
            "status": "FAIL",
            "step": "up-button-visibility",
            "afterDownY": after_down_y,
            "upVisible": up_visible,
        }

    btn_up.tap()
    page.wait_for_timeout(900)
    after_up_y = page.evaluate("Math.round(window.scrollY)")

    # Expect jumping down moved well past 1000px, and jumping up returned close to 0
    ok = after_down_y > 1000 and after_up_y < after_down_y - 600
    return {
        "name": "note-editor:scroll-jump-button",
        "status": "PASS" if ok else "FAIL",
        "downRect": down_rect,
        "afterDownY": after_down_y,
        "afterUpY": after_up_y,
    }


def main() -> int:
    app_url = os.environ.get("APP_URL")
    server_proc: subprocess.Popen[str] | None = None
    report: dict[str, Any] = {"url": app_url or DEFAULT_URL, "consoleErrors": [], "pageErrors": []}

    try:
        if not app_url:
            port = pick_free_port()
            app_url = f"http://127.0.0.1:{port}/"
            report["url"] = app_url
            server_proc = subprocess.Popen(
                ["npx", "vite", "preview", "--port", str(port), "--strictPort", "--host", "127.0.0.1"],
                cwd=str(REPO_ROOT),
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                start_new_session=True,
            )
            wait_for_server(app_url, timeout=20.0)

        seed = make_seed_payload()

        with sync_playwright() as p:
            browser = p.webkit.launch(headless=True)
            context = browser.new_context(
                viewport={"width": VIEWPORT_W, "height": VIEWPORT_H},
                device_scale_factor=3,
                is_mobile=True,
                has_touch=True,
                user_agent=IPHONE_UA,
                service_workers="block",
            )
            context.route("**/*.workers.dev/**", lambda route: route.abort())
            context.add_init_script(INIT_SCRIPT_TEMPLATE)
            page = context.new_page()

            page.on("console", lambda msg: report["consoleErrors"].append(msg.text) if msg.type == "error" else None)
            page.on("pageerror", lambda err: report["pageErrors"].append(str(err)))

            page.goto(app_url, wait_until="domcontentloaded", timeout=30000)
            page.evaluate(
                """async (seed) => {
                  await new Promise((resolve) => {
                    const req = indexedDB.deleteDatabase('giorno_archive');
                    req.onsuccess = () => resolve();
                    req.onerror = () => resolve();
                    req.onblocked = () => resolve();
                    setTimeout(resolve, 1500);
                  });
                  localStorage.clear();
                  localStorage.setItem('giorno_offline_ok', '1');
                  localStorage.setItem('giorno_sections_v1', JSON.stringify(seed.sections));
                  localStorage.setItem('giorno_notes_v1', JSON.stringify(seed.notes));
                }""",
                seed,
            )
            page.reload(wait_until="domcontentloaded", timeout=30000)
            page.wait_for_selector(".giornata-note-card", timeout=20000)
            page.wait_for_timeout(800)

            # Check initial static previews count
            preview_stats = page.evaluate(
                """() => ({
                  liveEditors: document.querySelectorAll('.giornata-feed-scroll .ProseMirror[contenteditable="true"]').length,
                  staticPreviews: document.querySelectorAll('.giornata-feed-scroll .giornata-static-preview').length,
                  feedScrollHeight: document.querySelector('.giornata-feed-scroll')?.scrollHeight || 0,
                  feedClientHeight: document.querySelector('.giornata-feed-scroll')?.clientHeight || 0,
                  mobileKbdBridgeStyle: (() => {
                    const b = document.querySelector('.mobile-kbd-bridge');
                    if (!b) return null;
                    const cs = getComputedStyle(b);
                    return { position: cs.position, top: cs.top, left: cs.left, opacity: cs.opacity, fontSize: cs.fontSize };
                  })(),
                })"""
            )
            report["giornataInitialStats"] = preview_stats

            # Suite 1: Layout & Overflow Audit (Giornata)
            g_closed = collect_layout_snapshot(page, "giornata:closed")
            report["suite1_giornata_closed"] = g_closed

            # Anchor around today's notes (wait a beat for Giornata initial pin to settle)
            giornata_anchor_top = page.evaluate(
                """() => {
                  const isDoc = document.documentElement.classList.contains('mobile-doc-scroll');
                  const s = document.querySelector('.giornata-feed-scroll');
                  const cards = Array.from(document.querySelectorAll('.giornata-note-card'));
                  const curY = isDoc ? window.scrollY : (s ? s.scrollTop : 0);
                  if (!s || !cards.length) return Math.round(curY);
                  const near = cards.find(c => {
                    const r = c.getBoundingClientRect();
                    return r.bottom > 180 && r.top < 800;
                  }) || cards[Math.max(0, cards.length - 2)];
                  const cr = near.getBoundingClientRect();
                  const baseTop = isDoc ? 0 : s.getBoundingClientRect().top;
                  return Math.max(0, Math.round(curY + (cr.top - baseTop) - 180));
                }"""
            )
            report["giornataAnchorScrollTop"] = giornata_anchor_top
            report["giornataCardsDiagnostic"] = page.evaluate(
                """() => {
                  const menuBtn = document.querySelector('.mobile-inline-menu-btn');
                  const topBar = document.querySelector('.top-bar');
                  return {
                    cards: Array.from(document.querySelectorAll('.giornata-note-card')).map(c => ({
                      top: Math.round(c.getBoundingClientRect().top),
                      bottom: Math.round(c.getBoundingClientRect().bottom),
                      text: (c.textContent || '').trim().slice(0, 32),
                    })),
                    menuBtn: menuBtn ? {
                      display: getComputedStyle(menuBtn).display,
                      visibility: getComputedStyle(menuBtn).visibility,
                      opacity: getComputedStyle(menuBtn).opacity,
                      rect: menuBtn.getBoundingClientRect().toJSON(),
                    } : null,
                    topBar: topBar ? {
                      display: getComputedStyle(topBar).display,
                      transform: getComputedStyle(topBar).transform,
                      rect: topBar.getBoundingClientRect().toJSON(),
                    } : null,
                    docClasses: document.documentElement.className,
                  };
                }"""
            )

            # Suite 2: Tap-to-Write (Giornata)
            report["suite2_tap_scenarios"] = [
                run_tap_scenario(page, "giornata:upper-half", ".giornata-feed-scroll", 200, 360, scroll_to_top=giornata_anchor_top),
                run_tap_scenario(page, "giornata:lower-half-clean-vv", ".giornata-feed-scroll", 580, 760, scroll_to_top=giornata_anchor_top, vv_pan_offset=0),
                run_tap_scenario(page, "giornata:lower-half-ios-vv-pan", ".giornata-feed-scroll", 580, 760, scroll_to_top=giornata_anchor_top, vv_pan_offset=280),
            ]

            # Try tapping a static preview lower down if any exist
            static_target_y = page.evaluate(
                """() => {
                  const isDoc = document.documentElement.classList.contains('mobile-doc-scroll');
                  const s = document.querySelector('.giornata-feed-scroll');
                  const sp = document.querySelector('.giornata-static-preview');
                  if (!s || !sp) return null;
                  const r = sp.getBoundingClientRect();
                  const curY = isDoc ? window.scrollY : s.scrollTop;
                  return Math.max(0, Math.round(curY + r.top - 600));
                }"""
            )
            if static_target_y is not None:
                report["suite2_tap_scenarios"].append(
                    run_tap_scenario(
                        page,
                        "giornata:static-preview-lower",
                        ".giornata-feed-scroll",
                        500,
                        780,
                        scroll_to_top=static_target_y,
                        prefer_static=True,
                    )
                )
            else:
                report["suite2_tap_scenarios"].append(
                    {"name": "giornata:static-preview-lower", "status": "SKIP", "reason": "All rendered notes were already live editors"}
                )

            # Toolbar popover test in Giornata
            report["suite1_toolbar_popovers"] = [run_toolbar_popover_test(page, "giornata", ".giornata-feed-scroll")]

            # Regression test: IMG_2267 tall-toolbar overscroll rescue
            report["suite4_regressions"] = [run_overscroll_behind_tall_toolbar_test(page, giornata_anchor_top)]

            # Suite 3: Input handlers in Giornata
            page.evaluate(
                f"""() => {{
                  if (document.documentElement.classList.contains('mobile-doc-scroll')) {{
                    window.scrollTo(0, {giornata_anchor_top});
                  }} else {{
                    const s = document.querySelector('.giornata-feed-scroll');
                    if (s) s.scrollTop = {giornata_anchor_top};
                  }}
                }}"""
            )
            report["suite3_giornata_inputs"] = run_input_handler_suite(page, "giornata", ".giornata-feed-scroll")

            # Navigate to NoteEditor (Progetto Alpha)
            if navigate_to_note_editor(page):
                page.wait_for_timeout(500)
                ne_closed = collect_layout_snapshot(page, "note-editor:closed")
                report["suite1_note_editor_closed"] = ne_closed

                report["suite2_tap_scenarios"].extend(
                    [
                        run_tap_scenario(page, "note-editor:upper-half", ".editor-body-scroll", 200, 360, scroll_to_top=300),
                        run_tap_scenario(page, "note-editor:lower-half-clean-vv", ".editor-body-scroll", 580, 760, scroll_to_top=300, vv_pan_offset=0),
                        run_tap_scenario(page, "note-editor:lower-half-ios-vv-pan", ".editor-body-scroll", 580, 760, scroll_to_top=300, vv_pan_offset=280),
                    ]
                )
                report["suite1_toolbar_popovers"].append(run_toolbar_popover_test(page, "note-editor", ".editor-body-scroll"))
                report["suite4_regressions"].append(run_scroll_jump_button_test(page))
                report["suite3_note_editor_inputs"] = run_input_handler_suite(page, "note-editor", ".editor-body-scroll")
            else:
                report["suite1_note_editor_closed"] = {"status": "SKIP", "reason": "Failed to open NoteEditor"}

            browser.close()
    finally:
        if server_proc is not None:
            try:
                os.killpg(os.getpgid(server_proc.pid), signal.SIGTERM)
            except ProcessLookupError:
                pass
            try:
                server_proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(os.getpgid(server_proc.pid), signal.SIGKILL)
                except ProcessLookupError:
                    pass

    # Print structured JSON report + concise summary
    print("=== FULL_JSON_REPORT_START ===")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    print("=== FULL_JSON_REPORT_END ===\n")

    print("=== SUMMARY ===")
    print(f"URL: {report['url']}")
    print(f"Giornata initial stats: {json.dumps(report.get('giornataInitialStats'))}")
    print(f"Console errors: {len(report['consoleErrors'])}, Page errors: {len(report['pageErrors'])}")
    if report["consoleErrors"]:
        for err in report["consoleErrors"][:5]:
            print(f"  [CONSOLE ERR] {err}")
    if report["pageErrors"]:
        for err in report["pageErrors"][:5]:
            print(f"  [PAGE ERR] {err}")

    print("\n-- Layout Closed Horizontal Overflow --")
    for key in ("suite1_giornata_closed", "suite1_note_editor_closed"):
        snap = report.get(key)
        if snap and "horizontalOverflow" in snap:
            print(f"  {snap['label']}: overflowX={snap['horizontalOverflow']} ({snap['docScrollWidth']} vs {snap['innerWidth']})")
        else:
            print(f"  {key}: {snap}")

    print("\n-- Toolbar Popover Submenus --")
    for pop in report.get("suite1_toolbar_popovers", []):
        print(f"  [{pop['status']}] {pop['name']} -> popover={pop.get('popover')}")

    print("\n-- Regression Checks (IMG_2267 Tall Toolbar & ScrollJumpButton) --")
    for reg in report.get("suite4_regressions", []):
        print(f"  [{reg['status']}] {reg['name']} -> {json.dumps(reg)}")

    print("\n-- Tap-to-Write Scenarios --")
    for sc in report.get("suite2_tap_scenarios", []):
        if sc["status"] == "SKIP":
            print(f"  [SKIP] {sc['name']}: {sc['reason']}")
        else:
            print(
                f"  [{sc['status']}] {sc['name']} | targetY={sc['target']['y']} | "
                f"dyTap(0/50/350)={sc['deltas']['dy_tap_0ms']}/{sc['deltas']['dy_tap_50ms']}/{sc['deltas']['dy_tap_350ms']} | "
                f"dyKbd={sc['deltas']['dy_kbd_vs_before']} | dyClose={sc['deltas']['dy_close_vs_before']} | "
                f"visible={sc['visibleAboveKeyboard']} | jumps={sc['trajectoryStats']['bigJumpsOver8px']} | "
                f"rev={sc['trajectoryStats']['directionReversals']} | flipsOnTap={len(sc['layoutFlipsOnTap'])}"
            )
            for issue in sc["issues"]:
                print(f"      -> {issue}")

    print("\n-- Input Handler Suites --")
    for key in ("suite3_giornata_inputs", "suite3_note_editor_inputs"):
        suite = report.get(key)
        if not suite:
            continue
        print(f"  Context: {suite.get('context')} | attrs={suite.get('editorAttrs')}")
        for tname, tres in suite.get("tests", {}).items():
            print(f"    [{tres['status']}] {tname}: {json.dumps({k: v for k, v in tres.items() if k not in ('events',)})}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
