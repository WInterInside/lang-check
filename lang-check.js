const { chromium } = require('playwright');
const fs = require('fs');

class langScanner {
  constructor({
    startUrl,
    base,
    maxPages = 3,
    regex = /[А-Яа-яЁё]/
  }) {
    this.startUrl = startUrl;
    this.base = base;
    this.maxPages = maxPages;
    this.regex = regex;

    this.visited = new Set();
    this.queue = [startUrl];
    this.report = [];
  }

  normalize(url) {
    return url.split('#')[0];
  }

  isInternal(url) {
    return url && url.startsWith(this.base);
  }

  isNoise(text) {
    return (
      text.includes('window.') ||
      text.includes('function') ||
      text.includes('"id":') ||
      text.includes('undefined') ||
      text.includes('null')
    );
  }

  async scan() {
    console.log('START DOM SCAN =>');

    const browser = await chromium.launch({ headless: true });

    this.browser = browser;
    this.page = await browser.newPage();

    while (this.queue.length && this.visited.size < this.maxPages) {
      await this.processNext();
    }

    await this.page.close();
    await browser.close();

    this.saveReport();

    console.log('FINISHED <=');
  }

  async processNext() {
    const url = this.normalize(this.queue.shift());
    if (!url || this.visited.has(url)) return;

    this.visited.add(url);

    console.log(`[SCAN] ${url}`);

    try {
      await this.page.goto(url, { waitUntil: 'networkidle' });
      await this.page.waitForTimeout(800);

      const domHits = await this.extractDomHits();
      if (domHits.length) {
        this.report.push({ url, type: 'dom', matches: domHits });
      }

      const altHits = await this.extractAltHits();
      if (altHits.length) {
        this.report.push({ url, type: 'alt', matches: altHits });
      }

      const metaHits = await this.extractMetaHits();
      if (metaHits.length) {
        this.report.push({ url, type: 'meta', matches: metaHits });
      }

      const jsonHits = await this.extractJsonLdHits();
      if (jsonHits.length) {
        this.report.push({ url, type: 'jsonld', matches: jsonHits });
      }

      await this.collectLinks();

      console.log(`[DONE] ${url}`);
    } catch (err) {
      this.report.push({
        url,
        type: 'error',
        error: err.message
      });

      console.log(`[ERROR] ${url}`);
    }
  }

  async extractDomHits() {
    return this.page.evaluate((r) => {
      const regex = new RegExp(r);
      const results = [];

      const walker = document.createTreeWalker(
        document.body,
        NodeFilter.SHOW_TEXT
      );

      while (walker.nextNode()) {
        const node = walker.currentNode;
        const text = node.textContent?.trim();

        if (!text || !regex.test(text)) continue;

        const el = node.parentElement;
        if (!el) continue;

        const tag = el.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') continue;

        results.push({
          text: text.slice(0, 120),
          class: el.className || null
        });
      }

      return results;
    }, this.regex.source);
  }

  async extractAltHits() {
    return this.page.evaluate((r) => {
      const regex = new RegExp(r);

      return [...document.images]
        .filter(img => img.alt && regex.test(img.alt))
        .map(img => ({
          text: img.alt,
          class: img.className || null
        }));
    }, this.regex.source);
  }

  async extractMetaHits() {
    return this.page.evaluate((r) => {
      const regex = new RegExp(r);

      return [...document.querySelectorAll('meta')]
        .map(m => m.outerHTML)
        .filter(m => regex.test(m))
        .map(m => m.replace(/\s+/g, ' ').slice(0, 200));
    }, this.regex.source);
  }

  async extractJsonLdHits() {
    return this.page.evaluate((r) => {
      const regex = new RegExp(r);

      return [...document.querySelectorAll('script[type="application/ld+json"]')]
        .map(s => s.textContent)
        .filter(t => t && regex.test(t))
        .map(t => t.slice(0, 250));
    }, this.regex.source);
  }

  async collectLinks() {
    const links = await this.page.$$eval('a', as =>
      as.map(a => a.href)
    );

    for (const l of links) {
      const n = this.normalize(l);

      if (this.isInternal(n) && !this.visited.has(n)) {
        this.queue.push(n);
      }
    }
  }

  saveReport() {
    const grouped = {};

    for (const item of this.report) {
      if (!grouped[item.type]) grouped[item.type] = [];
      grouped[item.type].push(item);
    }

    let html = `
    <html>
    <head>
      <meta charset="UTF-8">
      <title>Localization Report</title>
      <style>
        body {padding: 20px; }
        .block { margin-bottom: 40px; }
        .item { background: #f4f4f4; padding: 10px; margin: 10px 0; }
        pre { white-space: pre-wrap; }
      </style>
    </head>
    <body>
      <h1>Localization Report (DOM)</h1>
    `;

    for (const type in grouped) {
      html += `<div class="block"><h2>${type}</h2>`;

      grouped[type].forEach(item => {
        html += `<div class="item">`;
        html += `<div><b>URL:</b> ${item.url}</div>`;

        if (item.matches) {
          item.matches.forEach(m => {
            html += `<pre>${
              typeof m === 'string'
                ? m
                : JSON.stringify(m, null, 2)
            }</pre>`;
          });
        }

        if (item.error) {
          html += `<pre>${item.error}</pre>`;
        }

        html += `</div>`;
      });

      html += `</div>`;
    }

    html += `</body></html>`;

    fs.writeFileSync('report.html', html, 'utf-8');
    fs.writeFileSync('report.json', JSON.stringify(this.report, null, 2));

    console.log('\nREPORT SAVED: report.html + report.json');
  }
}

const scanner = new langScanner({
  startUrl: 'https://unagrande.yoga/es',
  base: 'https://unagrande.yoga/es',
  maxPages: 3,
  regex: /[А-Яа-яЁё]/
});

scanner.scan(); 