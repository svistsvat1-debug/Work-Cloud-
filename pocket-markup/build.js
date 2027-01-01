// Збирає один файл userscript: node build.js
const fs = require('fs'), path = require('path');
const version = require('./package.json').version;
const read = (f) => fs.readFileSync(path.join(__dirname, 'src', f), 'utf8');
const head = `// ==UserScript==
// @name         Авторазметка Pocket Option
// @description  FVG, ордер-блоки, уровни, трендовый канал и свечные паттерны поверх графика
// @version      ${version}
// @match        *://pocketoption.com/*
// @match        *://*.pocketoption.com/*
// @match        *://po.trade/*
// @match        *://*.po.trade/*
// @run-at       document-end
// @inject-into  page
// @grant        none
// @noframes
// ==/UserScript==
`;
const out = `${head}\n(function () {\nconst module = undefined;\n${read('engine.js').replace("typeof self !== 'undefined' ? self : this", 'window')}\n${read('overlay.js').replace('__VERSION__', version)}\n})();\n`;
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist', 'pocket-markup.user.js'), out);
console.log('dist/pocket-markup.user.js', (out.length / 1024).toFixed(1) + ' KB');
