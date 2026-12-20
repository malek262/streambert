const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

async function verifyControls() {
  const win = new BrowserWindow({
    width: 1060,
    height: 780,
    webPreferences: { backgroundThrottling: false },
  });
  const run = (code) => win.webContents.executeJavaScript(code);
  await win.loadFile(path.resolve("dist/visual/index.html"));
  await run(
    `document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => resolve(true))))`,
  );
  fs.mkdirSync("screenshots/discovery", { recursive: true });
  await run(`(async () => {
    const check = (ok, message) => { if (!ok) throw new Error(message); };
    const chips = [...document.querySelectorAll('.db-chip')];
    check(chips.length > 0, 'No filter chips');
    const icons = chips.map(chip => chip.querySelector('svg.db-chip__icon'));
    check(icons.every(Boolean), 'A filter has no icon');
    const box = icon => { const rect = icon.getBoundingClientRect(); return Math.round(rect.width) + 'x' + Math.round(rect.height); };
    check(new Set(icons.map(box)).size === 1, 'Filter icons differ in size');
    const style = icon => { const css = getComputedStyle(icon); return [css.strokeWidth, css.strokeLinecap, css.strokeLinejoin, css.fill].join(' '); };
    check(new Set(icons.map(style)).size === 1, 'Filter icons differ in style');
    for (const chip of chips) {
      check(chip.firstElementChild === chip.querySelector('svg.db-chip__icon'), 'Icon does not come first');
      check(!/[\u2300-\u23ff]/.test(chip.textContent), 'A filter still uses a text glyph');
    }
  })()`);
  for (const name of ["Country", "Runtime", "Release date"]) {
    await run(`(async () => {
      const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const check = (ok, message) => { if (!ok) throw new Error(message); };
      const label = ${JSON.stringify(name)};
      const get = selector => document.querySelector(selector);
      const chip = [...document.querySelectorAll('.db-chip')].find(el => el.querySelector('.db-chip__label').textContent === label);
      check(chip, 'Missing filter: ' + label);
      chip.click();
      await frame();
      if (label === 'Country') {
        const input = get('.db-popover input');
        input.focus();
        check(getComputedStyle(input).outlineStyle === 'none', 'Native outline visible');
      } else if (label === 'Runtime') {
        const range = get('input[type=range]');
        check(getComputedStyle(range).appearance === 'none', 'Native slider visible');
        check(Number(range.max) === 600, 'Saved runtime limit cannot be selected');
        check(getComputedStyle(get('.db-done')).backgroundColor === 'rgb(229, 9, 20)', 'Unexpected action color');
      } else {
        get('.date-end').click();
        await frame();
        check(get('.date-calendar') && get('.date-grid button'), 'Missing inline calendar');
        check(!get('.date-calendar .db-link'), 'An empty date cannot be cleared');
      }
      const bounds = get('.db-popover').getBoundingClientRect();
      check(bounds.right <= innerWidth && bounds.bottom <= innerHeight && bounds.top >= 0, label + ' is clipped');
      await get('.detail-rating img').decode();
      check(get('.detail-rating img').naturalWidth > 0, 'Missing rating mark');
    })()`);
    const capture = await win.webContents.capturePage();
    fs.writeFileSync(`screenshots/discovery/${name}.png`, capture.toPNG());
    await run(`(async () => {
      const day = document.querySelector('.date-grid button');
      if (day) day.click();
      await new Promise(resolve => requestAnimationFrame(resolve));
      document.querySelector('.db-done').click();
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (document.querySelector('.db-popover')) throw new Error('Apply did not close');
      if (day && !document.querySelector('.db-chip--active')) throw new Error('Date not applied');
    })()`);
  }
  await win.loadFile(path.resolve("dist/visual/index.html"), { search: "view=shelf" });
  await run(`(async () => {
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await document.fonts.ready;
    await frame();
    const rails = document.querySelectorAll('.rail');
    if (rails.length !== 2) throw new Error('Missing poster rails');
    const ranks = [...document.querySelectorAll('.rank-card')];
    if (ranks.length !== 10) throw new Error('Ranked shelf lost a card');
    // A rank is lit only while its card is hovered: at rest it is a translucent
    // numeral, never the accent colour.
    const hovered = new Set([...document.querySelectorAll('.rank-card:hover')]);
    // "color(srgb 1 1 1 / 0.08)" carries its alpha after the slash; an opaque
    // colour has none. No regex here: the block runs inside a template literal,
    // which would eat the backslashes.
    const alpha = (value) => {
      const text = String(value);
      const slash = text.lastIndexOf('/');
      if (slash === -1) return 1;
      const parsed = parseFloat(text.slice(slash + 1));
      return Number.isFinite(parsed) ? parsed : 1;
    };
    ranks.forEach((card, index) => {
      const num = card.querySelector('.rank-card__num');
      const label = num.getBoundingClientRect();
      const art = card.querySelector('.rank-card__poster').getBoundingClientRect();
      if (label.left < card.getBoundingClientRect().left - 1 || label.right > art.left) throw new Error('Rank outside its gutter: ' + (index + 1));
      if (num.textContent.trim() !== String(index + 1)) throw new Error('Rank is not a plain number');
      if (getComputedStyle(num, '::after').content !== 'none') throw new Error('Rank underline is still drawn');
      if (card.classList.contains('rank-card--top')) throw new Error('A rank is marked as permanently top');
      // A hovered card is mid-transition, so only the resting ones are read.
      if (hovered.has(card)) return;
      const style = getComputedStyle(num);
      if (style.webkitTextStrokeWidth !== '1.5px') throw new Error('Rank outline was not softened');
      if (style.color === 'rgb(255, 26, 36)') throw new Error('A rank is lit at rest');
      if (alpha(style.color) >= 0.5) throw new Error('A resting rank is not translucent');
    });
    for (const rail of rails) {
      const bounds = selector => rail.querySelector(selector).getBoundingClientRect();
      const arrow = bounds('.rail-arrow--right');
      const poster = bounds('.card-poster, .rank-card__poster');
      const edge = bounds('.rail-track').right;
      for (const card of rail.querySelector('.rail-track').children) {
        const rect = card.getBoundingClientRect();
        if (rect.left < edge - 1 && rect.right > edge + 1) throw new Error('Partial poster at rest');
      }
      if (arrow.left < bounds('.rail-track').right || arrow.right > innerWidth ||
          Math.abs(arrow.top + arrow.height / 2 - poster.top - poster.height / 2) > 3 ||
          getComputedStyle(rail.querySelector('.rail-arrow')).opacity !== '1') throw new Error('Rail navigation overlaps or is hidden');
      if (rail.querySelector('.rail-arrow--left')) throw new Error('Back arrow at start');
      const score = bounds('.card-rating');
      const genres = bounds('.poster-genres');
      if (score.top < poster.top + poster.height / 2 || score.bottom > genres.top || genres.bottom > poster.bottom + 1) throw new Error('Incorrect poster stacking');
    }
    document.querySelector('.saved-thumb__remove').click();
    await frame();
    const main = document.querySelector('.main');
    if (main.dataset.page !== 'home' || document.querySelectorAll('.saved-thumb').length !== 1) throw new Error('Shortcut removal failed');
    for (const [label, page] of [['Settings', 'settings'], ['Home', 'home'], ['Discover', 'discover']]) {
      main.scrollTop = 350;
      if (!main.scrollTop) throw new Error('Fixture did not scroll');
      document.querySelector('.sidebar-btn[aria-label="' + label + '"]').click();
      await frame();
      if (main.scrollTop || main.dataset.page !== page) throw new Error('Scroll persisted: ' + page);
    }
    document.querySelector('.saved-thumb__remove').focus();
    document.querySelector('.rail-arrow--right').click();
    await frame();
    if (!document.querySelector('.rail-track').scrollLeft) throw new Error('Arrow did not scroll');
    const logos = document.querySelectorAll('.provider-row img');
    if (logos.length !== 2 || logos[0].src !== logos[1].src) throw new Error('Inconsistent Netflix logo');
    const actions = document.querySelectorAll('.card-menu-btn');
    const open = async index => {
      actions[index].click();
      await frame();
      const button = actions[index].getBoundingClientRect();
      const menus = document.querySelectorAll('.card-actions');
      if (menus.length !== 1) throw new Error('Expected a single card menu');
      const rect = menus[0].getBoundingClientRect();
      if (Math.abs(rect.top - button.bottom) > 10 || rect.left > button.right || rect.right < button.left) throw new Error('Card menu not anchored');
      return menus[0];
    };
    await open(0);
    const menu = await open(1);
    if (!menu.textContent.includes('Mark entire series')) throw new Error('Series action missing');
    menu.querySelector('button').click();
    await frame();
    const card = actions[1].closest('.card');
    if (!card.querySelector('.watched-mark')) throw new Error('Series check missing');
    const trigger = actions[1].getBoundingClientRect();
    const check = card.querySelector('.card-watched-badge').getBoundingClientRect();
    if (check.left < trigger.right && trigger.left < check.right) throw new Error('Check obscures actions');
    await open(1);
    document.body.dispatchEvent(new PointerEvent('pointermove', {bubbles:true, pointerType:'mouse'}));
    await new Promise(resolve => setTimeout(resolve, 300));
    if (document.querySelector('.card-actions')) throw new Error('Menu stuck after pointer exit');
    await open(2);
    // A network wordmark sits on the page background; a production company
    // keeps its light plate because many of those logos are dark ink.
    const host = document.createElement('div');
    host.className = 'detail-page';
    host.innerHTML = '<div class="provider-row provider-row--network"><span class="brand-mark"><img alt=""></span></div>' +
      '<div class="provider-row provider-row--production"><span class="brand-mark"><img alt=""></span></div>';
    document.querySelector('.main').appendChild(host);
    const clear = 'rgba(0, 0, 0, 0)';
    if (getComputedStyle(host.querySelector('.provider-row--network .brand-mark')).backgroundColor !== clear) throw new Error('Network logo has a plate');
    if (getComputedStyle(host.querySelector('.provider-row--production .brand-mark')).backgroundColor === clear) throw new Error('Production plate is missing');
    host.remove();
  })()`);
  fs.writeFileSync(
    "screenshots/discovery/Shelves.png",
    (await win.webContents.capturePage()).toPNG(),
  );

  // A search survives a visit to a title: results, query, applied filters and
  // the scroll offset come back with the page.
  await win.loadFile(path.resolve("dist/visual/index.html"), {
    search: "view=session",
  });
  await run(`(async () => {
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const check = (ok, message) => { if (!ok) throw new Error(message); };
    // The container scrolls by layout pixels, so offsets land on fractions.
    const at = (value, target) => Math.abs(value - target) < 2;
    const main = document.querySelector('.main');
    const session = () => document.querySelector('[data-session]');
    document.querySelector('[data-open="movies"]').click();
    await frame();
    check(main.dataset.page === 'discover', 'Discover did not open');
    const input = document.querySelector('.db-input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '1');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.db-btn--primary').click();
    await frame();
    check(document.querySelectorAll('.session-result').length === 2, 'Search did not narrow the results');
    main.scrollTop = 300;
    await frame();
    check(at(main.scrollTop, 300), 'Discover did not scroll');
    document.querySelector('.session-result').click();
    await frame();
    check(main.dataset.page === 'movie' && main.scrollTop < 2, 'The title page did not reset');
    check(getComputedStyle(session()).display === 'none', 'The session is still visible');
    document.querySelector('[data-back]').click();
    await frame();
    check(main.dataset.page === 'discover', 'Back did not return to Discover');
    check(getComputedStyle(session()).display !== 'none', 'The session was not restored');
    check(document.querySelectorAll('.session-result').length === 2, 'The results were lost');
    check(document.querySelector('.db-input').value === '1', 'The query was lost');
    check(document.querySelector('[data-applied]').textContent === '1', 'The applied filter was lost');
    check(at(main.scrollTop, 300), 'The scroll offset was lost');
    document.querySelector('[data-open="series"]').click();
    await frame();
    check(document.querySelectorAll('.session-result').length === 0, 'A new category kept the old results');
    check(document.querySelector('.db-input').value === '', 'A new category kept the old query');
    check(main.scrollTop < 2, 'A new category kept the old offset');
  })()`);
}

app
  .whenReady()
  .then(verifyControls)
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
