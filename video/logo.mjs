import { createRequire } from 'node:module';
const require = createRequire('C:/Users/admin/AppData/Local/npm-cache/_npx/9833c18b2d85bc59/node_modules/');
const { chromium } = require('playwright');
const b = await chromium.launch({ channel: 'msedge' });
const p = await b.newPage({ viewport: { width: 256, height: 256 } });
await p.setContent(`<html><body style="margin:0;background:#0d0b18;display:grid;place-items:center;width:256px;height:256px"><img src="http://127.0.0.1:8811/web/public/logo-dark.svg" style="width:190px;height:190px"></body></html>`);
await p.waitForTimeout(500);
await p.screenshot({ path: 'C:/Users/admin/Downloads/DECAP/brand/decap-logo-256.png' });
await b.close();
