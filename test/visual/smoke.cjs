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
    for (const rail of rails) {
      const bounds = selector => rail.querySelector(selector).getBoundingClientRect();
      const arrow = bounds('.rail-arrow--right');
      const poster = bounds('.card-poster, .rank-card__poster');
      if (arrow.left < bounds('.rail-track').right || arrow.right > innerWidth ||
          Math.abs(arrow.top + arrow.height / 2 - poster.top - poster.height / 2) > 3 ||
          getComputedStyle(rail.querySelector('.rail-arrow')).opacity !== '1') throw new Error('Rail navigation overlaps or is hidden');
      if (bounds('.card-rating').top > poster.top + 15 || bounds('.poster-genres').bottom > poster.bottom + 1) throw new Error('Poster overlay outside artwork');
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
  })()`);
  fs.writeFileSync(
    "screenshots/discovery/Shelves.png",
    (await win.webContents.capturePage()).toPNG(),
  );
}

app
  .whenReady()
  .then(verifyControls)
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
