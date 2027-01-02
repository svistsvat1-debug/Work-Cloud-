// Збирає один файл userscript: node build.js
const fs = require('fs'), path = require('path');
const version = require('./package.json').version;
const read = (f) => fs.readFileSync(path.join(__dirname, 'src', f), 'utf8');
const URL = 'https://raw.githubusercontent.com/svistsvat1-debug/Work-Cloud-/claude/funny-shannon-ikrhj0/pocket-markup/dist/pocket-markup.user.js';
const head = `// ==UserScript==
// @name         Авторазметка Pocket Option
// @description  Сигнали за перевіреними стратегіями, динамічна підтримка, сильні рівні, FVG, ордер-блоки, ліквідність і патерни поверх графіка
// @version      ${version}
// @match        *://pocketoption.com/*
// @match        *://*.pocketoption.com/*
// @match        *://po.trade/*
// @match        *://*.po.trade/*
// @updateURL    ${URL}
// @downloadURL  ${URL}
// @run-at       document-end
// @inject-into  page
// @grant        none
// @noframes
// ==/UserScript==
`;
const out = `${head}\n(function () {\nconst module = undefined;\n${['patterns.js', 'engine.js', 'signals.js'].map((f) => read(f).replace("typeof self !== 'undefined' ? self : this", 'window')).join('\n')}\n${read('overlay.js').replace('__VERSION__', version)}\n})();\n`;
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist', 'pocket-markup.user.js'), out);
console.log('dist/pocket-markup.user.js', (out.length / 1024).toFixed(1) + ' KB');
