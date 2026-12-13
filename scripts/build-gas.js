#!/usr/bin/env node
// 把 web/ 打包成 Google Apps Script 用的單一檔案 gas/Index.html
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const web = (p) => fs.readFileSync(path.join(root, 'web', p), 'utf8');

let html = web('index.html');
html = html.replace(/\s*<link rel="(manifest|icon|apple-touch-icon)"[^>]*>/g, '');
html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, href) => `<style>\n${web(href)}\n</style>`);
html = html.replace(/<script src="([^"]+)"><\/script>/g, (_, src) => {
  const js = web(src);
  if (/<\/script/i.test(js)) throw new Error(src + ' 內含 </script>，無法內嵌');
  return `<script>\n${js}\n</script>`;
});
const out = path.join(root, 'gas', 'Index.html');
fs.writeFileSync(out, html);
console.log('已產生', path.relative(root, out), Math.round(html.length / 1024) + ' KB');
